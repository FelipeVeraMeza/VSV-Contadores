// ============================================================================
// OPERACIÓN RENTA COMO SERVICIO · 04-12-2026
// ----------------------------------------------------------------------------
// La renta de un año deja de ser un SÍ/NO a mano en la ficha:
//
//   por contratar ──link──▶ link enviado ──paga por Flow──▶ pagada (+ factura)
//         │                                                    ▲
//         └──────── «Marcar contratada» (lista, transferencia) ┘ contratada
//
// Reglas que no se negocian (las mismas de la oficina virtual):
//   · UN link vivo por empresa y año. Flow no anula por la API: si hay uno
//     vigente por otro monto, no se crea otro; se pide anularlo en Flow.
//   · Sin pago confirmado en Flow no hay factura, y se emite UNA sola: el
//     contrato pasa de «pendiente» a «emitiendo» con un UPDATE condicional y,
//     si el robot falla, NO se reintenta solo (pudo alcanzar a firmar en el
//     SII): queda una tarea para revisarlo.
//   · La factura de la renta es un cobro APARTE: no se le pasa el mes del
//     servicio al robot, para que nunca salde la mensualidad del cliente.
//   · Una externa nunca se crea sola desde la página pública: el equipo la da
//     de alta con un botón, sin plan mensual y sin F29.
// ============================================================================
import { pool } from '../../database/db.js';
import { FRONTEND_URL } from '../../../config.js';
import { decrypt, encrypt, generateHash } from '../../utils/crypto.js';
import { cleanRut, formatRut } from '../../lib/rut.js';
import { anioTributarioActual } from '../../lib/rentaFormulario.js';
import {
  correosDe, datosFacturaRenta, estadoServicio, glosaRenta, grupoServicio, leerPrecioNeto, mensajeLinkPago,
  motivoSinRecordatorio, precioSugerido, regimenParaFicha, servicioContratado, totalConIva, VIA_CONTRATO,
} from '../../lib/rentaServicio.js';

export class ErrorRenta extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const nombre = (usuario) => usuario?.nombre || 'Sistema';
const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  } finally { c.release(); }
}

export const anotarEvento = (db, { organizacionId, empresaId, anio, tipo, texto = null, usuario = null, en = null }) => db.query(
  `INSERT INTO renta_evento (organizacion_id, empresa_id, anio_tributario, tipo, texto, usuario_id, usuario_nombre, created_at)
   VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::timestamptz, now()))`,
  [organizacionId || null, empresaId, anio, tipo, texto, usuario?.usuarioId || null, usuario?.nombre || null, en]);

/** El enlace del formulario con el RUT puesto. Siempre el de producción. */
export const enlaceFormularioRut = (rut) =>
  `${FRONTEND_URL}/formulario-renta${rut ? `?rut=${cleanRut(rut)}` : ''}`;

const rutLegible = (cifrado) => { const r = cifrado ? decrypt(cifrado) : null; return r ? formatRut(r) : null; };

// ---------------------------------------------------------------------------
// EL CONTRATO DEL AÑO
// ---------------------------------------------------------------------------
/** El contrato del año, bloqueado. Si no hay, nace «por contratar». */
export async function contratoBloqueado(c, { organizacionId, empresaId, anio }) {
  await c.query(
    `INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario) VALUES ($1, $2, $3)
     ON CONFLICT (empresa_id, anio_tributario) DO NOTHING`, [organizacionId || null, empresaId, anio]);
  const { rows: [k] } = await c.query(
    `SELECT * FROM renta_contrato WHERE empresa_id = $1 AND anio_tributario = $2 FOR UPDATE`, [empresaId, anio]);
  return k;
}

/**
 * La ficha del CRM («Contrato renta») dice lo mismo que el contrato del año en
 * curso: SÍ cuando queda contratada o pagada, NO cuando se cancela. Los años
 * anteriores no la tocan.
 */
export async function sincronizarFicha(c, empresaId, anio, contratada) {
  if (anio !== anioTributarioActual()) return;
  await c.query(
    `UPDATE empresa SET contrato_renta = $2 WHERE id = $1 AND contrato_renta IS DISTINCT FROM $2`, [empresaId, contratada]);
}

/** ¿Tiene un link de Flow vivo? Para avisar que hay que anularlo a mano. */
async function linkVivo(c, k) {
  if (!k.pago_flow_id) return null;
  const { rows: [p] } = await c.query(
    `SELECT commerce_order, monto FROM pago_flow
      WHERE id = $1 AND estado = 'pendiente' AND (vence_at IS NULL OR vence_at > now())`, [k.pago_flow_id]);
  return p || null;
}
const avisoLink = (p) => (p
  ? `Tenía un link de pago vigente por ${pesos(p.monto)}: anúlalo en el panel de Flow (orden ${p.commerce_order}) para que no pague dos veces.`
  : null);

/** Agrega una empresa a la renta del año («por contratar»). */
export async function agregar({ organizacionId, empresaId, anio, usuario }) {
  return enTransaccion(async (c) => {
    const { rowCount: nueva } = await c.query(
      `INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario) VALUES ($1, $2, $3)
       ON CONFLICT (empresa_id, anio_tributario) DO NOTHING`, [organizacionId || null, empresaId, anio]);
    const k = await contratoBloqueado(c, { organizacionId, empresaId, anio });
    if (!nueva && k.estado !== 'cancelada') return { contrato: k, yaEstaba: true };
    const { rows: [x] } = await c.query(
      `UPDATE renta_contrato SET estado = CASE WHEN estado = 'cancelada' THEN 'por_contratar' ELSE estado END,
              actualizado_por = $2, updated_at = now() WHERE id = $1 RETURNING *`, [k.id, nombre(usuario)]);
    await anotarEvento(c, { organizacionId, empresaId, anio, tipo: 'servicio', texto: 'Agregada a la renta (por contratar)', usuario });
    return { contrato: x, yaEstaba: false };
  });
}

/**
 * «Marcar contratada»: la lista de quienes ya la contrataron, un pago por
 * transferencia o una renta incluida en el plan. No emite factura.
 */
export async function marcarContratada({ organizacionId, empresaId, anio, via = 'manual', nota = null, usuario }) {
  if (!['manual', 'lista'].includes(via)) throw new ErrorRenta('Vía desconocida.');
  return enTransaccion(async (c) => {
    const k = await contratoBloqueado(c, { organizacionId, empresaId, anio });
    if (servicioContratado(k.estado)) return { contrato: k, sinCambios: true };
    const aviso = avisoLink(await linkVivo(c, k));
    const texto = String(nota || '').trim().slice(0, 500) || null;
    const { rows: [x] } = await c.query(
      `UPDATE renta_contrato SET estado = 'contratada', via = $2, contratada_at = now(), nota = COALESCE($3, nota),
              actualizado_por = $4, updated_at = now()
        WHERE id = $1 RETURNING *`, [k.id, via, texto, nombre(usuario)]);
    await sincronizarFicha(c, empresaId, anio, true);
    await anotarEvento(c, {
      organizacionId, empresaId, anio, tipo: 'servicio', usuario,
      texto: `Renta contratada (${VIA_CONTRATO[via].toLowerCase()})${texto ? `: ${texto}` : ''}${aviso ? `. ${aviso}` : ''}`,
    });
    return { contrato: x, aviso };
  });
}

export async function cancelar({ organizacionId, empresaId, anio, motivo = null, usuario }) {
  return enTransaccion(async (c) => {
    const k = await contratoBloqueado(c, { organizacionId, empresaId, anio });
    if (k.estado === 'pagada') {
      throw new ErrorRenta('Ya pagó por Flow: no se cancela desde acá. Si corresponde devolver, anula la factura con una nota de crédito.', 409);
    }
    if (k.estado === 'cancelada') return { contrato: k, sinCambios: true };
    const aviso = avisoLink(await linkVivo(c, k));
    const texto = String(motivo || '').trim().slice(0, 500);
    const { rows: [x] } = await c.query(
      `UPDATE renta_contrato SET estado = 'cancelada', actualizado_por = $2, updated_at = now() WHERE id = $1 RETURNING *`,
      [k.id, nombre(usuario)]);
    await sincronizarFicha(c, empresaId, anio, false);
    await anotarEvento(c, {
      organizacionId, empresaId, anio, tipo: 'servicio', usuario,
      texto: `Renta cancelada${texto ? `: ${texto}` : ''}${aviso ? `. ${aviso}` : ''}`,
    });
    return { contrato: x, aviso };
  });
}

// ---------------------------------------------------------------------------
// EL LINK DE PAGO
// ---------------------------------------------------------------------------
const flowPorDefecto = async () => {
  const [pf, flow] = await Promise.all([import('../flow/pagosFlow.js'), import('../flow/flowApi.js')]);
  return { pf, flow };
};

/**
 * Crea (o reutiliza) el link de Flow por el precio NETO que escribió el equipo;
 * el link cobra neto + IVA. `deps` permite probarlo sin Flow.
 */
export async function linkDePago({ organizacionId, empresaId, anio, precioNeto, correo = null, usuario }, deps = {}) {
  const neto = leerPrecioNeto(precioNeto);
  if (!neto) throw new ErrorRenta('Escribe el precio neto (desde $1.000).');
  const total = totalConIva(neto);
  const { pf, flow } = deps.pf && deps.flow ? deps : await flowPorDefecto();

  // 1 · Reservar: un segundo clic (o un compañero a la vez) no crea otro link.
  const prep = await enTransaccion(async (c) => {
    const { rows: [emp] } = await c.query(
      `SELECT id, razon_social, email_corporativo, es_prueba FROM empresa
        WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [empresaId, organizacionId || null]);
    if (!emp) throw new ErrorRenta('Esa empresa no existe.', 404);
    if (emp.es_prueba) throw new ErrorRenta('Es una empresa de prueba: no se le cobra.', 409);
    const k = await contratoBloqueado(c, { organizacionId, empresaId, anio });
    if (servicioContratado(k.estado)) throw new ErrorRenta('La renta de esta empresa ya está contratada.', 409);
    if (k.link_creando_at && new Date(k.link_creando_at) > new Date(Date.now() - 120_000)) {
      throw new ErrorRenta('Ya se está creando un link para esta empresa. Espera unos segundos.', 409);
    }
    const { rows: [previo] } = k.pago_flow_id
      ? await c.query(`SELECT id, commerce_order, url, monto, estado, vence_at, detalle, fecha_pago, origen FROM pago_flow WHERE id = $1`, [k.pago_flow_id])
      : { rows: [] };
    await c.query(`UPDATE renta_contrato SET link_creando_at = now() WHERE id = $1`, [k.id]);
    return { emp, k, previo };
  });

  const { emp, k, previo } = prep;
  try {
    const para = correosDe(correo)[0] || correosDe(emp.email_corporativo)[0];
    if (!para) throw new ErrorRenta('La empresa no tiene un correo válido en la ficha: escríbelo para mandar el link.');

    // 2 · Un link anterior: ¿sigue vivo? Flow no los anula por la API.
    if (previo && ['pendiente', 'pagado'].includes(previo.estado)) {
      const vigente = previo.url && (!previo.vence_at || new Date(previo.vence_at) > new Date(Date.now() + 3600_000));
      if (previo.estado === 'pendiente' && vigente && Math.round(Number(previo.monto)) !== total) {
        const f = await flow.estadoPorOrden(previo.commerce_order);
        const { pago } = await pf.registrarDesdeFlow({ ...f, commerceOrder: previo.commerce_order, monto: f.monto ?? previo.monto }, { organizacionId });
        if (f.estado === 'pagado') {
          await alConfirmarPagoFlow({ ...pago, origen: previo.origen, detalle: previo.detalle });
          throw new ErrorRenta('Ese cliente ya pagó el link anterior: la renta quedó pagada.', 409);
        }
        if (f.estado === 'pendiente') {
          throw new ErrorRenta(`Ya tiene un link vigente por ${pesos(previo.monto)}. Flow no deja anularlo desde acá: anúlalo en el panel de Flow (orden ${previo.commerce_order}) y vuelve a intentarlo.`, 409);
        }
      }
      if (previo.estado === 'pagado') {
        await alConfirmarPagoFlow(previo);
        throw new ErrorRenta('Ese cliente ya pagó el link anterior: la renta quedó pagada.', 409);
      }
    }

    // 3 · El link. crearEnlace reutiliza uno vivo del mismo contrato y monto.
    let r;
    try {
      r = await pf.crearEnlace({
        organizacionId, origen: 'renta', empresaId, monto: total, email: para,
        asunto: `Operación Renta ${anio - 1} · ${emp.razon_social}`,
        detalle: { rentaContrato: k.id, anio }, creadoPor: usuario?.usuarioId || null,
      });
    } catch (e) {
      if (e?.yaPagado) throw new ErrorRenta('Ese cliente ya pagó el link: la renta quedará pagada al confirmarse el pago.', 409);
      throw e;
    }

    const x = await enTransaccion(async (c) => {
      const { rows: [y] } = await c.query(
        `UPDATE renta_contrato SET estado = 'link_enviado', precio_neto = $2, pago_flow_id = $3, link_enviado_at = now(),
                link_creando_at = NULL, actualizado_por = $4, updated_at = now()
          WHERE id = $1 AND estado NOT IN ('pagada', 'contratada') RETURNING *`,
        [k.id, neto, r.pago.id, nombre(usuario)]);
      if (y) {
        await anotarEvento(c, {
          organizacionId, empresaId, anio, tipo: 'servicio', usuario,
          texto: `Link de pago por ${pesos(neto)} + IVA = ${pesos(total)} para ${para}${r.reutilizado ? ' (el mismo que ya estaba vigente)' : ''}`,
        });
      }
      return y;
    });
    if (!x) throw new ErrorRenta('La renta quedó contratada mientras se creaba el link: no lo mandes.', 409);
    return {
      enlace: r.enlace, neto, total, correo: para, reutilizado: Boolean(r.reutilizado),
      mensaje: mensajeLinkPago({ anio, enlace: r.enlace, razonSocial: emp.razon_social, neto }),
    };
  } finally {
    await pool.query(`UPDATE renta_contrato SET link_creando_at = NULL WHERE id = $1 AND link_creando_at IS NOT NULL`, [k.id]).catch(() => {});
  }
}

/**
 * «¿Pagó?»: le pregunta a Flow por el link del contrato (por si el aviso de
 * Flow no llegó). Si está pagado, sigue como si el aviso hubiera llegado.
 */
export async function revisarPago({ organizacionId, empresaId, anio }, deps = {}) {
  const { pf, flow } = deps.pf && deps.flow ? deps : await flowPorDefecto();
  const { rows: [k] } = await pool.query(
    `SELECT rc.*, p.commerce_order, p.estado AS pago_estado, p.monto AS pago_monto, p.origen AS pago_origen, p.detalle AS pago_detalle
       FROM renta_contrato rc LEFT JOIN pago_flow p ON p.id = rc.pago_flow_id
      WHERE rc.empresa_id = $1 AND rc.anio_tributario = $2 AND rc.organizacion_id IS NOT DISTINCT FROM $3::uuid`,
    [empresaId, anio, organizacionId || null]);
  if (!k?.commerce_order) throw new ErrorRenta('Esta empresa no tiene un link de pago.', 404);
  let pago;
  if (k.pago_estado === 'pagado') {
    ({ rows: [pago] } = await pool.query(`SELECT * FROM pago_flow WHERE id = $1`, [k.pago_flow_id]));
  } else {
    const f = await flow.estadoPorOrden(k.commerce_order);
    ({ pago } = await pf.registrarDesdeFlow({ ...f, commerceOrder: k.commerce_order, monto: f.monto ?? k.pago_monto }, { organizacionId }));
  }
  if (pago?.estado === 'pagado') await alConfirmarPagoFlow({ ...pago, origen: 'renta', detalle: pago.detalle || k.pago_detalle });
  return { estado: pago?.estado || k.pago_estado };
}

// ---------------------------------------------------------------------------
// EL PAGO CONFIRMADO
// ---------------------------------------------------------------------------
/** Lo llama flow.controllers.js (efectosDePago) cuando Flow confirma un pago. */
export async function alConfirmarPagoFlow(pago, deps = {}) {
  if (pago?.origen !== 'renta') return null;
  const idDetalle = String(pago.detalle?.rentaContrato || '').match(ES_UUID)?.[0] || null;
  const r = await enTransaccion(async (c) => {
    const { rows: [k] } = await c.query(
      `SELECT rc.*, e.razon_social FROM renta_contrato rc JOIN empresa e ON e.id = rc.empresa_id
        WHERE rc.pago_flow_id = $1::uuid OR rc.id = $2::uuid
        ORDER BY (rc.pago_flow_id = $1::uuid) DESC LIMIT 1 FOR UPDATE OF rc`, [pago.id, idDetalle]);
    if (!k) return null;
    if (k.estado === 'pagada') return { k, recien: false };
    const ctx = { organizacionId: k.organizacion_id, empresaId: k.empresa_id, anio: k.anio_tributario };
    const esperado = k.precio_neto ? totalConIva(k.precio_neto) : null;
    if (esperado === null || Math.round(Number(pago.monto)) !== esperado) {
      // Una nota en el historial se pierde: queda además una TAREA (09-12-2026).
      // Flow avisa más de una vez y «¿Pagó?» vuelve a preguntar: una sola vez por orden.
      const texto = `Flow informó un pago de ${pesos(pago.monto)} (orden ${pago.commerce_order || '—'}) y el link era por ${pesos(esperado)}: revisar antes de facturar.`;
      const { rows: [ya] } = await c.query(
        `SELECT 1 FROM renta_evento WHERE empresa_id = $1 AND anio_tributario = $2 AND tipo = 'pago' AND texto = $3 LIMIT 1`,
        [k.empresa_id, k.anio_tributario, texto]);
      if (!ya) {
        await anotarEvento(c, { ...ctx, tipo: 'pago', texto });
        await crearTarea(c, {
          ...ctx, prioridad: 'alta',
          titulo: `Operación Renta · ${k.razon_social}: pago de Flow por un monto distinto`,
          descripcion: `${texto}\n\nLa renta NO quedó pagada y la factura NO se emitió. Revisa el pago en Flow: si corresponde, marca la renta contratada a mano y emite la factura por el monto pagado; si no, devuélvelo.`,
        });
      }
      return { k, recien: false, revisar: true };
    }
    const antes = k.estado;
    const { rows: [x] } = await c.query(
      `UPDATE renta_contrato SET estado = 'pagada', via = 'flow', pagado_at = COALESCE($2::timestamptz, now()), pago_flow_id = $3,
              doc_estado = CASE WHEN doc_estado = 'no_aplica' THEN 'pendiente' ELSE doc_estado END, updated_at = now()
        WHERE id = $1 RETURNING *`, [k.id, pago.fecha_pago || null, pago.id]);
    await sincronizarFicha(c, k.empresa_id, k.anio_tributario, true);
    const doble = antes === 'contratada' || antes === 'cancelada';
    await anotarEvento(c, {
      ...ctx, tipo: 'pago',
      texto: `Pagó ${pesos(pago.monto)} por Flow (orden ${pago.commerce_order || '—'}): renta contratada${doble ? `. OJO: estaba «${antes}» a mano; revisar que no haya pagado dos veces` : ''}`,
    });
    if (doble) {
      await crearTarea(c, {
        ...ctx, prioridad: 'alta',
        titulo: `Operación Renta · ${k.razon_social}: revisar posible pago doble`,
        descripcion: `Pagó el link de Flow (${pesos(pago.monto)}, orden ${pago.commerce_order || '—'}) pero la renta ya estaba «${antes}». La factura se emite igual porque el pago entró; si pagó dos veces, devolver uno y emitir la nota de crédito.`,
      });
    }
    return { k: { ...x, razon_social: k.razon_social }, recien: true };
  });
  if (r?.recien && deps.sinFactura !== true) programarFactura(r.k.id);
  return r?.k || null;
}

// ---------------------------------------------------------------------------
// LA FACTURA · sale sola al pagar
// ---------------------------------------------------------------------------
const INTENTOS_CUENTA_OCUPADA = 10;

/** Sin esperar: la respuesta a Flow no espera al robot del SII. */
export function programarFactura(id, intento = 0) {
  // Las pruebas NUNCA abren el SII (qa/rentaPostgres.mjs pone QA_SIN_SII=1).
  if (process.env.QA_SIN_SII === '1') return;
  setImmediate(async () => {
    const r = await emitirFactura(id);
    if (r?.reintentar && intento < INTENTOS_CUENTA_OCUPADA) {
      const t = setTimeout(() => programarFactura(id, intento + 1), 3 * 60_000);
      t.unref?.();
    }
  });
}

/** Una tarea de la renta, al responsable de la empresa (o sin responsable). */
export async function crearTarea(c, { organizacionId, empresaId, titulo, descripcion, prioridad = 'alta' }) {
  const { rows: [t] } = await c.query(
    `INSERT INTO tarea (organizacion_id, empresa_id, titulo, descripcion, tipo, prioridad, estado, responsable_id, origen, visibilidad)
     SELECT $1::uuid, $2::uuid, $3, $4, 'ticket', $5, 'pendiente', e.responsable_id, 'manual', 'proyecto'
       FROM empresa e WHERE e.id = $2::uuid
     RETURNING id`,
    [organizacionId || null, empresaId, String(titulo).slice(0, 200), descripcion, prioridad]);
  return t?.id || null;
}

async function aTareaManual(id, { estado = 'error', motivo, titulo, descripcion }) {
  await enTransaccion(async (c) => {
    const { rows: [k] } = await c.query(
      `UPDATE renta_contrato SET doc_estado = $2, doc_error = $3, updated_at = now() WHERE id = $1 RETURNING *`,
      [id, estado, String(motivo).slice(0, 500)]);
    const ctx = { organizacionId: k.organizacion_id, empresaId: k.empresa_id, anio: k.anio_tributario };
    await anotarEvento(c, { ...ctx, tipo: 'factura', texto: `Factura no emitida: ${motivo}` });
    if (titulo) await crearTarea(c, { ...ctx, titulo, descripcion });
  });
}

const robotPorDefecto = async (datos, credenciales) => {
  const { emitirFacturaPuppeteer } = await import('../../components/facturacion/scripts/factura_manual.mjs');
  return emitirFacturaPuppeteer(datos, credenciales);
};

const textoFactura = (k, rut, neto) => [
  `Razón social: ${k.razon_social}`, `RUT: ${formatRut(rut)}`, `Correo: ${correosDe(k.email_corporativo)[0] || '—'}`,
  `Monto: ${pesos(neto)} neto + IVA = ${pesos(totalConIva(neto))} (ya pagado por Flow)`,
  `Detalle: ${glosaRenta(k.anio_tributario)}`,
].join('\n');

/**
 * Emite la factura del contrato si le toca. Nunca lanza.
 * `deps` permite probarlo sin el SII (qa/casos/renta-servicio-api.test.mjs).
 */
export async function emitirFactura(id, deps = {}) {
  // Segundo freno: en pruebas, el robot real no se carga nunca.
  if (!deps.robot && process.env.QA_SIN_SII === '1') return { omitida: true };
  try {
    const util = await import('../../utils/credencialesFacturacion.js');
    const candado = deps.candado || await import('../../utils/candadoSii.js');
    const robot = deps.robot || robotPorDefecto;
    const credenciales = (deps.credenciales || util.credencialesDelSistema)();
    const puedeUsar = deps.puedeUsarCuenta || util.puedeUsarCuentaDelSistema;

    const { rows: [k] } = await pool.query(
      `SELECT rc.*, e.razon_social, e.rut_encrypted, e.email_corporativo, e.es_prueba, p.estado AS pago_estado
         FROM renta_contrato rc JOIN empresa e ON e.id = rc.empresa_id LEFT JOIN pago_flow p ON p.id = rc.pago_flow_id
        WHERE rc.id = $1`, [id]);
    if (!k || k.doc_estado !== 'pendiente') return { omitida: true };
    const titulo = `Operación Renta · ${k.razon_social}: emitir la factura a mano`;

    // SIN PAGO CONFIRMADO DE FLOW, NO HAY FACTURA.
    if (k.pago_estado !== 'pagado') {
      await aTareaManual(id, { estado: 'tarea_manual', motivo: 'no hay un pago confirmado en Flow' });
      return { ok: false, motivo: 'sin pago' };
    }
    if (k.es_prueba) {
      await aTareaManual(id, { estado: 'tarea_manual', motivo: 'es una empresa de prueba: no se emite' });
      return { ok: false, motivo: 'prueba' };
    }
    const rut = decrypt(k.rut_encrypted);
    if (!rut) {
      await aTareaManual(id, { estado: 'tarea_manual', motivo: 'la empresa no tiene RUT en la ficha', titulo, descripcion: `Completa el RUT y emite la factura:\n\n${textoFactura(k, '', k.precio_neto)}` });
      return { ok: false, motivo: 'sin rut' };
    }
    if (!credenciales?.DTE_RUT || !credenciales?.DTE_PASS || !(await puedeUsar(k.organizacion_id))) {
      const motivo = 'la cuenta del SII del sistema no está configurada o no es de esta organización';
      await aTareaManual(id, { estado: 'tarea_manual', motivo, titulo, descripcion: `No se pudo emitir sola: ${motivo}.\n\n${textoFactura(k, rut, k.precio_neto)}` });
      return { ok: false, motivo };
    }
    const clave = candado.claveDeCuenta(credenciales);
    if (candado.cuentaOcupada(clave)) return { reintentar: true, motivo: 'la cuenta del SII está ocupada' };

    // Tomarla: solo una vez, aunque dos procesos lleguen juntos.
    const { rows: [tomada] } = await pool.query(
      `UPDATE renta_contrato SET doc_estado = 'emitiendo', doc_tomado_at = now(), doc_intentos = doc_intentos + 1, updated_at = now()
        WHERE id = $1 AND doc_estado = 'pendiente' RETURNING *`, [id]);
    if (!tomada) return { omitida: true };

    candado.tomarCuenta(clave, `factura de la Operación Renta de ${k.razon_social}`, 'Operación Renta');
    let resultado = null; let error = null;
    try {
      resultado = await robot(datosFacturaRenta({
        empresaId: k.empresa_id, organizacionId: k.organizacion_id, rut: cleanRut(rut), razonSocial: k.razon_social,
        correo: correosDe(k.email_corporativo)[0], anioTributario: k.anio_tributario, neto: Number(k.precio_neto),
      }), credenciales);
    } catch (e) { error = e; } finally { candado.soltarCuenta(clave); }

    if (error || !resultado?.ok || !resultado?.folio) {
      const motivo = String(error?.message || resultado?.error || 'el robot no devolvió folio').slice(0, 400);
      await aTareaManual(id, {
        estado: 'error', motivo, titulo: `Operación Renta · ${k.razon_social}: revisar el SII y emitir la factura`,
        descripcion: `El robot falló: ${motivo}\n\nANTES de emitir, revisa en el SII si la factura alcanzó a salir (el robot pudo caerse después de firmar). Si salió, anota el folio en Operación Renta («Anotar folio»); si no, emítela con estos datos:\n\n${textoFactura(k, rut, k.precio_neto)}`,
      });
      return { ok: false, motivo };
    }
    const folio = String(resultado.folio).trim();
    await registrarFolio(id, folio, { automatica: true, correoEnviado: resultado.correoEnviado });
    const pagada = await pagarConFlow(id, deps);
    return { ok: true, folio, pagada };
  } catch (e) {
    console.error(`❌ [RENTA] emitirFactura(${id}):`, e.message);
    return { ok: false, motivo: e.message };
  }
}

/** Deja el folio en el contrato y liga el pago de Flow a su cobro. */
async function registrarFolio(id, folio, { automatica = false, correoEnviado = false, usuario = null } = {}) {
  await enTransaccion(async (c) => {
    const { rows: [k] } = await c.query(
      `UPDATE renta_contrato SET doc_estado = 'emitido', doc_folio = $2, doc_emitido_at = now(), doc_error = NULL, updated_at = now()
        WHERE id = $1 RETURNING *`, [id, folio]);
    const ctx = { organizacionId: k.organizacion_id, empresaId: k.empresa_id, anio: k.anio_tributario };
    const { rows: [cobro] } = await c.query(
      `SELECT id FROM cobro_mensual WHERE TRIM(folio) = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid
        ORDER BY created_at DESC LIMIT 1`, [folio, k.organizacion_id]);
    if (cobro) {
      await c.query(`UPDATE cobro_mensual SET nota_precio = COALESCE(nota_precio, $2) WHERE id = $1`,
        [cobro.id, `Operación Renta ${k.anio_tributario - 1}`]);
      if (k.pago_flow_id) {
        await c.query(`UPDATE pago_flow SET cobro_id = $2, empresa_id = COALESCE(empresa_id, $3) WHERE id = $1 AND cobro_id IS NULL`,
          [k.pago_flow_id, cobro.id, k.empresa_id]);
      }
    }
    await anotarEvento(c, {
      ...ctx, tipo: 'factura', usuario,
      texto: `Factura N° ${folio} ${automatica ? 'emitida' : 'anotada a mano'}${correoEnviado ? ' y enviada al cliente por el SII' : ''}${cobro ? '' : '. No quedó su cobro en el CRM: revisar en Cobro del Mes'}`,
    });
  });
}

/**
 * La factura de una renta pagada nace PAGADA: la misma aprobación de «Pagos
 * por aprobar» (pagosFlow.aprobar), con el pago de Flow contra su factura.
 * Nunca lanza: si falla, el pago queda en «Pagos por aprobar» como siempre.
 */
export async function pagarConFlow(id, deps = {}) {
  try {
    const { rows: [k] } = await pool.query(
      `SELECT rc.organizacion_id, rc.empresa_id, rc.anio_tributario, rc.pago_flow_id, rc.doc_folio,
              p.estado AS pago_estado, p.revision, p.monto,
              (SELECT c.id FROM cobro_mensual c WHERE TRIM(c.folio) = TRIM(rc.doc_folio)
                  AND c.organizacion_id IS NOT DISTINCT FROM rc.organizacion_id ORDER BY c.created_at DESC LIMIT 1) AS cobro_id
         FROM renta_contrato rc JOIN pago_flow p ON p.id = rc.pago_flow_id WHERE rc.id = $1`, [id]);
    if (!k || !k.doc_folio || !k.cobro_id || k.pago_estado !== 'pagado' || k.revision !== 'por_revisar') return false;
    const aprobar = deps.aprobar || (await import('../flow/pagosFlow.js')).aprobar;
    await aprobar({
      organizacionId: k.organizacion_id, usuario: { id: null, nombre: 'Sistema · Operación Renta (pagado por Flow)' },
      origen: 'flow', id: k.pago_flow_id, aplicaciones: [{ cobroId: k.cobro_id, monto: Number(k.monto) }],
      via: 'orden', confianza: 'exacta', nota: `Operación Renta ${k.anio_tributario - 1}: factura N° ${k.doc_folio} emitida contra el pago de Flow.`,
    });
    await anotarEvento(pool, {
      organizacionId: k.organizacion_id, empresaId: k.empresa_id, anio: k.anio_tributario, tipo: 'factura',
      texto: `Factura N° ${k.doc_folio} marcada PAGADA con el pago de Flow`,
    });
    return true;
  } catch (e) {
    console.warn(`⚠️ [RENTA] ${id}: la factura no quedó pagada sola:`, e.message);
    return false;
  }
}

/** Reintentar una factura que quedó «pendiente» (la cuenta del SII estuvo ocupada). */
export async function reintentarFactura({ organizacionId, empresaId, anio }) {
  const { rows: [k] } = await pool.query(
    `SELECT id, doc_estado FROM renta_contrato WHERE empresa_id = $1 AND anio_tributario = $2 AND organizacion_id IS NOT DISTINCT FROM $3::uuid`,
    [empresaId, anio, organizacionId || null]);
  if (!k) throw new ErrorRenta('Esta empresa no tiene renta este año.', 404);
  // Un «error» NO se reintenta: el robot pudo alcanzar a firmar. Se revisa el
  // SII y se anota el folio.
  if (k.doc_estado !== 'pendiente') throw new ErrorRenta('Solo se reintenta una factura pendiente. Si falló, revisa el SII y anota el folio.', 409);
  programarFactura(k.id);
  return { programada: true };
}

/** El equipo emitió la factura a mano (tras un error del robot): anota el folio. */
export async function anotarFolio({ organizacionId, empresaId, anio, folio, usuario }, deps = {}) {
  const f = String(folio || '').trim();
  if (!/^\d{1,10}$/.test(f)) throw new ErrorRenta('Escribe el número de folio.');
  const { rows: [k] } = await pool.query(
    `SELECT id, estado, doc_estado FROM renta_contrato WHERE empresa_id = $1 AND anio_tributario = $2 AND organizacion_id IS NOT DISTINCT FROM $3::uuid`,
    [empresaId, anio, organizacionId || null]);
  if (!k || k.estado !== 'pagada') throw new ErrorRenta('Solo una renta pagada lleva factura.', 409);
  if (!['error', 'tarea_manual'].includes(k.doc_estado)) throw new ErrorRenta('Esta factura no está esperando un folio.', 409);
  await registrarFolio(k.id, f, { usuario });
  return { pagada: await pagarConFlow(k.id, deps) };
}

// ---------------------------------------------------------------------------
// EL PANEL
// ---------------------------------------------------------------------------
// Cliente mensual = un plan MENSUAL vigente (contabilidad), no solo «activa»:
// una externa dada de alta queda activa y sin plan, y debe seguir «externa».
const SQL_CLIENTE_MENSUAL = `(e.en_cartera IS NOT FALSE AND e.activo IS NOT FALSE AND EXISTS (
    SELECT 1 FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id
     WHERE ep.empresa_id = e.id AND ep.fecha_termino IS NULL
       AND COALESCE(to_jsonb(p)->>'periodicidad', 'mensual') = 'mensual'))`;

/**
 * Los clientes de la renta del año: con contrato (que no esté cancelado), los
 * marcados «Contrato renta» en el CRM, y quien abrió o envió el formulario.
 */
export async function filasPanel({ organizacionId, anio, visibles }) {
  const { rows } = await pool.query(
    `SELECT e.id, e.razon_social, e.rut_encrypted, u.nombre AS responsable,
            e.email_corporativo AS correo, COALESCE(NULLIF(e.whatsapp, ''), e.telefono_corporativo) AS telefono,
            e.contrato_renta, ${SQL_CLIENTE_MENSUAL} AS cliente_mensual,
            f.version, f.created_at AS enviado_at, f.revisado_at, f.revisado_por,
            COALESCE(a.n, 0)::int AS aperturas, a.primera AS abierto_at,
            h.tipo AS ultimo_tipo, h.texto AS ultimo_texto, h.created_at AS ultimo_at,
            rc.estado AS contrato_estado, rc.via, rc.precio_neto, rc.link_enviado_at, rc.pagado_at, rc.contratada_at,
            rc.doc_estado, rc.doc_folio, rc.doc_error,
            pf.estado AS pago_estado, pf.commerce_order,
            CASE WHEN pf.estado = 'pendiente' AND (pf.vence_at IS NULL OR pf.vence_at > now()) THEN pf.url END AS link_url,
            ant.precio_neto AS precio_anterior
       FROM empresa e
       LEFT JOIN usuario u ON u.id = e.responsable_id
       LEFT JOIN renta_contrato rc ON rc.empresa_id = e.id AND rc.anio_tributario = $2
       LEFT JOIN pago_flow pf ON pf.id = rc.pago_flow_id
       LEFT JOIN LATERAL (
            SELECT x.precio_neto FROM renta_contrato x
             WHERE x.empresa_id = e.id AND x.anio_tributario < $2 AND x.precio_neto IS NOT NULL
             ORDER BY x.anio_tributario DESC LIMIT 1) ant ON true
       LEFT JOIN LATERAL (
            SELECT version, created_at, revisado_at, revisado_por FROM renta_formulario
             WHERE empresa_id = e.id AND anio_tributario = $2 ORDER BY version DESC LIMIT 1) f ON true
       LEFT JOIN LATERAL (
            SELECT count(*) AS n, min(created_at) AS primera FROM renta_evento
             WHERE empresa_id = e.id AND anio_tributario = $2 AND tipo = 'apertura') a ON true
       LEFT JOIN LATERAL (
            SELECT tipo, texto, created_at FROM renta_evento
             WHERE empresa_id = e.id AND anio_tributario = $2 ORDER BY created_at DESC LIMIT 1) h ON true
      WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND ($3::uuid[] IS NULL OR e.id = ANY($3::uuid[]))
        AND e.es_principal IS NOT TRUE AND e.es_prueba IS NOT TRUE
        AND ( (rc.id IS NOT NULL AND rc.estado <> 'cancelada')
           OR (rc.id IS NULL AND e.contrato_renta IS TRUE)
           OR f.version IS NOT NULL OR a.n > 0 )
      ORDER BY e.razon_social`, [organizacionId || null, anio, visibles]);
  return rows.map(({ rut_encrypted, contrato_renta, cliente_mensual, contrato_estado, precio_anterior, ...c }) => {
    const servicio = estadoServicio({ estado: contrato_estado === 'cancelada' ? null : contrato_estado, contratoRentaFicha: contrato_renta === true && !contrato_estado });
    return {
      ...c, rut: rutLegible(rut_encrypted), clienteMensual: cliente_mensual, servicio,
      grupo: grupoServicio({ estado: servicio, clienteMensual: cliente_mensual }),
      linkVigente: Boolean(c.link_url),
      // El de este año si ya se mandó un link; si no, el pactado del año anterior.
      precioSugerido: precioSugerido({ precioNeto: c.precio_neto ?? precio_anterior }),
    };
  });
}

// ---------------------------------------------------------------------------
// RECORDATORIOS · botón del equipo, prueba primero
// ---------------------------------------------------------------------------
/** Quiénes reciben y quiénes no (con el motivo). Lo mismo arma la vista previa y el envío. */
export async function destinatariosRecordatorio({ organizacionId, anio, visibles, tipo }) {
  const filas = await filasPanel({ organizacionId, anio, visibles });
  const incluidos = []; const excluidos = [];
  for (const c of filas) {
    const no = motivoSinRecordatorio(c, tipo);
    if (no) { excluidos.push({ id: c.id, razonSocial: c.razon_social, motivo: no }); continue; }
    incluidos.push({
      id: c.id, empresaId: c.id, razonSocial: c.razon_social, correos: correosDe(c.correo),
      enlace: tipo === 'pago' ? c.link_url : enlaceFormularioRut(c.rut), neto: c.precio_neto ? Number(c.precio_neto) : null,
    });
  }
  return { incluidos, excluidos };
}

/** ¿Mandó una prueba de este recordatorio en la última hora? */
export async function hizoPrueba({ usuarioId, tipo, anio }) {
  const { rows } = await pool.query(
    `SELECT 1 FROM bitacora_sistema
      WHERE modulo = 'renta' AND accion = 'recordatorio_prueba' AND usuario_id = $1
        AND detalle->>'tipo' = $2 AND detalle->>'anio' = $3 AND created_at > now() - interval '1 hour' LIMIT 1`,
    [usuarioId, tipo, String(anio)]);
  return rows.length > 0;
}

// ---------------------------------------------------------------------------
// LAS CLAVES DEL FORMULARIO → LA FICHA · 09-12-2026
// ---------------------------------------------------------------------------
// Antes había que copiarlas a mano y quedaban para siempre en cada envío. Ahora
// el equipo las pasa con un botón (después de probarlas en el SII) y, al
// pasarlas, SALEN del formulario: queda una sola copia, la de la ficha.
// Columnas de la ficha (las mismas que lee el formulario público):
//   empresa       → empresa_credenciales.web_password_encrypted
//   representante → empresa_credenciales.sii_password_encrypted (entra con el RUT del representante)
// Las de los socios no tienen lugar en la ficha: se quedan en el formulario.
const nombreClave = (t) => (t === 'empresa' ? 'la clave de la empresa' : 'la clave del representante legal');

/** Escribe en la ficha las claves que vengan. Devuelve cuáles pasó. */
export async function pasarClavesAFicha(c, { empresaId, claves = {}, rutRepresentante = null }) {
  const web = claves.empresa ? encrypt(String(claves.empresa)) : null;
  const sii = claves.representante ? encrypt(String(claves.representante)) : null;
  if ((claves.empresa && !web) || (claves.representante && !sii)) throw new Error('No se pudieron cifrar las claves.');
  if (web || sii) {
    await c.query(
      `INSERT INTO empresa_credenciales (empresa_id, sii_rut_encrypted, sii_email_encrypted, sii_password_encrypted, web_password_encrypted)
       SELECT e.id, COALESCE(e.rut_encrypted, ''), '', COALESCE($2::text, ''), COALESCE($3::text, '') FROM empresa e WHERE e.id = $1
       ON CONFLICT (empresa_id) DO UPDATE SET
          sii_password_encrypted = COALESCE($2::text, empresa_credenciales.sii_password_encrypted),
          web_password_encrypted = COALESCE($3::text, empresa_credenciales.web_password_encrypted),
          updated_at = NOW()`,
      [empresaId, sii, web]);
  }
  if (rutRepresentante) {
    const limpio = cleanRut(rutRepresentante);
    await c.query(`UPDATE empresa SET rut_rep_encrypted = $2, rut_rep_hash = $3 WHERE id = $1`,
      [empresaId, encrypt(limpio), generateHash(limpio)]);
  }
  return [web && 'empresa', sii && 'representante'].filter(Boolean);
}

/**
 * Saca esas claves de los envíos del año (hasta `hastaVersion`: una más nueva
 * no se toca) y deja anotado en cada uno que quedaron en la ficha.
 */
export async function quitarClavesPasadas(c, { empresaId, anio, tipos, usuario, hastaVersion = null }) {
  const { rows } = await c.query(
    `SELECT id, claves_encrypted, datos FROM renta_formulario
      WHERE empresa_id = $1 AND anio_tributario = $2 AND claves_encrypted IS NOT NULL
        AND ($3::int IS NULL OR version <= $3::int)
      FOR UPDATE`, [empresaId, anio, hastaVersion]);
  for (const r of rows) {
    const claro = decrypt(r.claves_encrypted);
    if (!claro) throw new Error('No se pudieron descifrar las claves.');
    const todas = JSON.parse(claro);
    const quitadas = tipos.filter((t) => t in todas);
    if (!quitadas.length) continue;
    for (const t of quitadas) delete todas[t];
    const resto = Object.keys(todas).length ? encrypt(JSON.stringify(todas)) : null;
    if (Object.keys(todas).length && !resto) throw new Error('No se pudieron cifrar las claves.');
    const d = r.datos || {};
    await c.query(`UPDATE renta_formulario SET claves_encrypted = $2, datos = $3::jsonb WHERE id = $1`, [r.id, resto, JSON.stringify({
      ...d,
      clavesEnFicha: [...new Set([...(d.clavesEnFicha || []), ...quitadas])],
      clavesEnFichaAt: new Date().toISOString(),
      clavesEnFichaPor: nombre(usuario),
    })]);
  }
}

/**
 * «Pasar a la ficha» de un envío: sus claves de la empresa y del representante
 * y, si el cliente cambió el RUT del representante, también ese RUT (con él se
 * entra al SII). `formulario` ya viene revisado (organización y cartera).
 */
export async function clavesAFicha({ formulario, usuario }) {
  if (!formulario.empresa_id) throw new ErrorRenta('Primero da de alta la empresa en el CRM.', 409);
  return enTransaccion(async (c) => {
    const { rows: [f] } = await c.query(`SELECT * FROM renta_formulario WHERE id = $1 FOR UPDATE`, [formulario.id]);
    const claro = f.claves_encrypted ? decrypt(f.claves_encrypted) : null;
    if (f.claves_encrypted && !claro) throw new Error('No se pudieron descifrar las claves.');
    const claves = claro ? JSON.parse(claro) : {};
    const d = f.datos || {};
    const rutRep = d.cambios?.includes('rutRepresentante') && d.rutRepresentante && !d.rutRepEnFicha ? d.rutRepresentante : null;
    if (!claves.empresa && !claves.representante && !rutRep) {
      throw new ErrorRenta('Este envío no trae claves de la empresa ni del representante para pasar a la ficha.', 409);
    }
    const tipos = await pasarClavesAFicha(c, { empresaId: f.empresa_id, claves, rutRepresentante: rutRep });
    if (tipos.length) {
      await quitarClavesPasadas(c, { empresaId: f.empresa_id, anio: f.anio_tributario, tipos, usuario, hastaVersion: f.version });
    }
    // El RUT del representante se pasa una vez: un segundo clic no tiene nada que hacer.
    if (rutRep) await c.query(`UPDATE renta_formulario SET datos = datos || '{"rutRepEnFicha": true}'::jsonb WHERE id = $1`, [f.id]);
    const partes = [...tipos.map(nombreClave), ...(rutRep ? ['el RUT del representante legal'] : [])];
    await anotarEvento(c, {
      organizacionId: f.organizacion_id, empresaId: f.empresa_id, anio: f.anio_tributario, tipo: 'novedad', usuario,
      texto: `Pasó a la ficha del cliente ${partes.join(' y ')} (envío ${f.version}). Las claves ya no quedan en el formulario.`,
    });
    return { pasadas: tipos, rutRepresentante: Boolean(rutRep), descripcion: partes.join(' y ') };
  });
}

// ---------------------------------------------------------------------------
// EXTERNAS · el formulario largo y el alta del equipo
// ---------------------------------------------------------------------------
export const hashRut = (rut) => generateHash(cleanRut(rut));

/** El último envío de cada externa del año (sin ficha todavía, o las ya resueltas). */
export async function externasDelAnio({ organizacionId, anio, soloPendientes = false }) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (f.rut_hash) f.id, f.rut_hash, f.rut_encrypted, f.razon_social, f.version, f.datos, f.created_at,
            f.alta_estado, f.alta_at, f.alta_por, f.empresa_id, f.claves_encrypted IS NOT NULL AS envio_claves
       FROM renta_formulario f
      WHERE f.organizacion_id IS NOT DISTINCT FROM $1::uuid AND f.anio_tributario = $2 AND f.alta_estado IS NOT NULL
        AND ($3::boolean IS NOT TRUE OR f.alta_estado = 'por_dar_de_alta')
      ORDER BY f.rut_hash, f.version DESC`, [organizacionId || null, anio, soloPendientes]);
  return rows.map(({ rut_encrypted, rut_hash, ...r }) => ({ ...r, rut: rutLegible(rut_encrypted) }))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

/**
 * Da de alta en el CRM a una externa: cliente activo, SIN plan mensual y SIN
 * F29 (si no, cae en el Cobro del Mes y en la cartera del F29). Su renta queda
 * «por contratar»: después se le manda el link.
 */
export async function darDeAltaExterna({ organizacionId, formularioId, usuario }) {
  return enTransaccion(async (c) => {
    const { rows: [elegido] } = await c.query(
      `SELECT * FROM renta_formulario WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE`,
      [formularioId, organizacionId || null]);
    if (!elegido || !elegido.alta_estado) throw new ErrorRenta('Ese formulario no existe.', 404);
    if (elegido.alta_estado !== 'por_dar_de_alta' || elegido.empresa_id) throw new ErrorRenta('Esa externa ya fue resuelta.', 409);
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`renta-ext:${elegido.rut_hash}`]);
    // La ficha nace con su ÚLTIMO envío (el botón puede venir de uno anterior).
    const { rows: [f] } = await c.query(
      `SELECT * FROM renta_formulario WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND empresa_id IS NULL
          AND anio_tributario = $3
        ORDER BY version DESC LIMIT 1`, [elegido.rut_hash, organizacionId || null, elegido.anio_tributario]);
    const rut = decrypt(f.rut_encrypted);
    if (!rut) throw new Error('No se pudo leer el RUT de la externa.');
    const d = f.datos || {};

    const { rows: [existe] } = await c.query(
      `SELECT id, razon_social FROM empresa WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid LIMIT 1`,
      [f.rut_hash, organizacionId || null]);
    let empresaId = existe?.id;
    let clavesPasadas = [];
    if (!empresaId) {
      const rutRep = d.rutRepresentante ? cleanRut(d.rutRepresentante) : null;
      const { rows: [nueva] } = await c.query(
        `INSERT INTO empresa (razon_social, rut_encrypted, rut_hash, giro, regimen_tributario, email_corporativo,
                              rut_rep_encrypted, rut_rep_hash, organizacion_id, activo, en_cartera, es_nuevo)
         VALUES ($1, $2, $3, 'Por definir', $8, $4, $5, $6, $7::uuid, true, true, true)
         RETURNING id`,
        [f.razon_social, encrypt(cleanRut(rut)), f.rut_hash, d.correo || null,
         rutRep ? encrypt(rutRep) : null, rutRep ? generateHash(rutRep) : null, organizacionId || null,
         // El régimen que contestó (09-12-2026); antes quedaba «Por definir» igual.
         regimenParaFicha(d.regimenTributario)]);
      empresaId = nueva.id;
      // Sin F29: la ficha tributaria lo dice. Solo a la empresa recién creada:
      // si ya existía (un cliente de verdad), su ficha no se toca.
      await c.query(
        `INSERT INTO empresa_ficha_tributaria (empresa_id, organizacion_id, declara_f29) VALUES ($1, $2::uuid, false)
         ON CONFLICT (empresa_id) DO NOTHING`, [empresaId, organizacionId || null]);
      // Sus claves del SII pasan a la ficha nueva (09-12-2026): no hay nada que
      // pisar. A una ficha que ya existía NO: ahí el equipo usa «Pasar a la ficha».
      const claves = f.claves_encrypted ? JSON.parse(decrypt(f.claves_encrypted) || '{}') : {};
      clavesPasadas = await pasarClavesAFicha(c, { empresaId, claves });
    }
    // Sus envíos pasan a la ficha, numerados después de los que ya tuviera.
    await c.query(
      `UPDATE renta_formulario r
          SET empresa_id = $1, alta_estado = 'dada_de_alta', alta_at = now(), alta_por = $4,
              version = r.version + COALESCE((SELECT max(x.version) FROM renta_formulario x
                                               WHERE x.empresa_id = $1 AND x.anio_tributario = r.anio_tributario), 0)
        WHERE r.rut_hash = $2 AND r.organizacion_id IS NOT DISTINCT FROM $3::uuid AND r.empresa_id IS NULL`,
      [empresaId, f.rut_hash, organizacionId || null, nombre(usuario)]);
    if (clavesPasadas.length) {
      await quitarClavesPasadas(c, { empresaId, anio: f.anio_tributario, tipos: clavesPasadas, usuario });
    }
    await contratoBloqueado(c, { organizacionId, empresaId, anio: f.anio_tributario });
    const ctx = { organizacionId, empresaId, anio: f.anio_tributario };
    await anotarEvento(c, { ...ctx, tipo: 'envio', texto: 'Envió el formulario de externas (antes de tener ficha)', en: f.created_at });
    await anotarEvento(c, {
      ...ctx, tipo: 'servicio', usuario,
      texto: existe ? `Ya estaba en el CRM como «${existe.razon_social}»: sus respuestas quedaron en esa ficha. Renta por contratar.`
        : `Dada de alta en el CRM desde el formulario de externas: sin plan mensual y sin F29. Renta por contratar.${clavesPasadas.length ? ` Claves del SII en la ficha: ${clavesPasadas.map(nombreClave).join(' y ')}.` : ''}`,
    });
    return { empresaId, yaExistia: Boolean(existe), clavesPasadas };
  });
}

export async function descartarExterna({ organizacionId, formularioId, motivo, usuario }) {
  const m = String(motivo || '').trim().slice(0, 300);
  if (m.length < 3) throw new ErrorRenta('Escribe por qué se descarta.');
  const { rows: [f] } = await pool.query(
    `SELECT rut_hash, alta_estado FROM renta_formulario WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [formularioId, organizacionId || null]);
  if (!f?.alta_estado) throw new ErrorRenta('Ese formulario no existe.', 404);
  if (f.alta_estado !== 'por_dar_de_alta') throw new ErrorRenta('Esa externa ya fue resuelta.', 409);
  await pool.query(
    `UPDATE renta_formulario SET alta_estado = 'descartada', alta_at = now(), alta_por = $3
      WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND empresa_id IS NULL`,
    [f.rut_hash, organizacionId || null, `${nombre(usuario)}: ${m}`]);
  return { descartada: true };
}
