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
import { randomInt, timingSafeEqual } from 'node:crypto';
import { pool } from '../../database/db.js';
import { FRONTEND_URL } from '../../../config.js';
import { decrypt, encrypt, generateHash } from '../../utils/crypto.js';
import { cleanRut, formatRut } from '../../lib/rut.js';
import { anioTributarioActual } from '../../lib/rentaFormulario.js';
import {
  ALFABETO_CLAVE, correoBienvenida, correoRecordatorio, correoEtapa, leerClaveAcceso, correoInsistencia, correoLinkPago, correosDe, etapaRenta, glosaNombraA, netoDeTotal, datosFacturaRenta, estadoServicio, glosaRenta, grupoServicio,
  INSISTENCIA, leerPrecioNeto, MAX_LINKS_BLOQUE, motivoSinLinkBloque, MARCA_BIENVENIDA, MARCA_INSISTENCIA, mensajeLinkPago, motivoSinInsistir,
  motivoSinRecordatorio, netoBloque, netoParaRenovar, precioBaseRenta, precioRentaDelMes, precioRentaSugerido, proximaAlzaRenta, regimenParaFicha, segundosLinkRenta, servicioContratado, totalConIva, VIA_CONTRATO,
} from '../../lib/rentaServicio.js';
import { contratoDeToken, enlacePagoRenta } from './enlacePago.js';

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

/** El enlace del formulario con el RUT puesto (y la clave, si la tiene: entra directo). Siempre el de producción. */
export const enlaceFormularioRut = (rut, clave = null) =>
  `${FRONTEND_URL}/formulario-renta${rut ? `?rut=${cleanRut(rut)}${clave ? `&clave=${leerClaveAcceso(clave)}` : ''}` : ''}`;

// ---------------------------------------------------------------------------
// LA CLAVE DE ACCESO DEL CLIENTE · 10-12-2026
// ---------------------------------------------------------------------------
// Nace cuando la renta está contratada (al mandarle el formulario) y no cambia:
// es la «clave infinita» del correo. Cifrada en renta_contrato.acceso_encrypted.
export const nuevaClaveAcceso = () => Array.from({ length: 8 }, () => ALFABETO_CLAVE[randomInt(ALFABETO_CLAVE.length)]).join('');

/** La clave de esa renta; la crea si está contratada y no tenía. null si no está contratada. */
export async function claveAccesoDe(db, { empresaId, anio }) {
  const { rows: [k] } = await db.query(
    `UPDATE renta_contrato SET acceso_encrypted = COALESCE(acceso_encrypted, $3)
      WHERE empresa_id = $1 AND anio_tributario = $2 AND estado IN ('pagada', 'contratada')
      RETURNING acceso_encrypted`, [empresaId, anio, encrypt(nuevaClaveAcceso())]);
  return k ? decrypt(k.acceso_encrypted) : null;
}

// Intentos fallidos (además del límite por IP de la ruta). 16-12-2026: se
// cuentan por empresa Y por IP. Contados solo por empresa, cualquiera con el
// RUT (que es público) tecleaba 10 claves malas y dejaba al cliente una hora
// sin poder entrar. Ahora el bloqueo cae sobre quien se equivoca: 10 por hora
// desde una IP. Y un tope por empresa, alto, frena a quien prueba desde muchas
// IPs (31^8 claves posibles: 200 por hora no alcanzan ni para empezar).
const fallosAcceso = new Map();
const HORA_MS = 3600_000;
const MAX_POR_IP = 10;
const MAX_POR_EMPRESA = 200;
export const _reiniciarAccesos = () => fallosAcceso.clear();
const recientes = (llave, ahora) => (fallosAcceso.get(llave) || []).filter((t) => ahora - t < HORA_MS);
const anotarFallo = (llave, ahora) => {
  if (fallosAcceso.size > 20_000) {
    for (const [k, v] of fallosAcceso) if (!v.some((t) => ahora - t < HORA_MS)) fallosAcceso.delete(k);
  }
  fallosAcceso.set(llave, [...recientes(llave, ahora), ahora].slice(-MAX_POR_EMPRESA));
};

/**
 * ¿Puede entrar, y a QUÉ AÑO? → { estado, anio }.
 *
 * 15-12-2026 · UN PAGO = UN AÑO TRIBUTARIO: la clave es de un contrato, y un
 * contrato es de un año. Nunca se llena un año que no se pagó (Simple Pyme:
 * «pueden ponerse vivos, llenar 2 años y pagar 1»). Cada envío es de UN año.
 *   'ok'          la clave es de una renta pagada o contratada: entra a ESE año
 *                 y a los otros que la empresa tenga pagados (`anios`).
 *   'cancelada'   la clave es de una renta que se canceló: no entra.
 *   'falta' | 'incorrecta' | 'bloqueado'
 * 16-12-2026: sin clave no entra NADIE, tampoco una empresa sin renta con clave.
 * El RUT es público: con él solo se abría el formulario de cualquier cliente.
 */
export async function revisarAcceso({ empresaId, clave, ip = null, ahora = Date.now() }) {
  const { rows } = await pool.query(
    `SELECT anio_tributario, estado, acceso_encrypted FROM renta_contrato
      WHERE empresa_id = $1 AND acceso_encrypted IS NOT NULL ORDER BY anio_tributario DESC`, [empresaId]);
  const deEmpresa = `e:${empresaId}`;
  const deIp = `e:${empresaId}|ip:${ip || '?'}`;
  if (recientes(deIp, ahora).length >= MAX_POR_IP
    || recientes(deEmpresa, ahora).length >= MAX_POR_EMPRESA) return { estado: 'bloqueado', anio: null };
  const dada = leerClaveAcceso(clave);
  if (!dada) return { estado: 'falta', anio: null };
  const a = Buffer.from(dada);
  const k = rows.find((r) => {
    const guardada = decrypt(r.acceso_encrypted);
    const b = guardada ? Buffer.from(leerClaveAcceso(guardada)) : null;
    return b && a.length === b.length && timingSafeEqual(a, b);
  });
  if (!k) { anotarFallo(deIp, ahora); anotarFallo(deEmpresa, ahora); return { estado: 'incorrecta', anio: null }; }
  fallosAcceso.delete(deIp);
  if (!['pagada', 'contratada'].includes(k.estado)) return { estado: 'cancelada', anio: k.anio_tributario };
  // 16-12-2026: con la clave de un año entra; puede llenar los otros años que también pagó.
  const { rows: pagados } = await pool.query(
    `SELECT anio_tributario FROM renta_contrato
      WHERE empresa_id = $1 AND estado IN ('pagada', 'contratada') ORDER BY anio_tributario DESC`, [empresaId]);
  return { estado: 'ok', anio: k.anio_tributario, anios: pagados.map((r) => r.anio_tributario) };
}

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
    if (k.estado === 'pagada' || pagoRegistrado(k)) {
      throw new ErrorRenta(`Ya pagó${k.estado === 'pagada' ? ' por Flow' : ' por transferencia'}: no se cancela desde acá. Si corresponde devolver, anula la factura con una nota de crédito.`, 409);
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
      `SELECT e.id, e.razon_social, e.email_corporativo, e.es_prueba, ${SQL_CLIENTE_MENSUAL} AS cliente_mensual FROM empresa e
        WHERE e.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [empresaId, organizacionId || null]);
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
  // La lista de precios (10-12-2026): el link vence al terminar el mes y, si
  // es el precio de lista del mes, el correo avisa cuánto sube después.
  // Un externo sin precio de lista parte en $100.000 (precioBaseRenta).
  const ahora = new Date();
  const base = precioBaseRenta({ precioBase: k.precio_base, clienteMensual: emp.cliente_mensual });
  const alza = base && precioRentaDelMes(base, ahora, anio) === neto ? proximaAlzaRenta(base, ahora, anio) : null;
  const vigenciaSegundos = base ? segundosLinkRenta(base, ahora, anio) : null;
  try {
    // A TODOS los correos de la ficha del CRM (hasta 3), o a los que escribió el
    // equipo. Flow solo acepta uno: el primero, que recibe el comprobante.
    const destinatarios = correosDe(correo).length ? correosDe(correo) : correosDe(emp.email_corporativo);
    const para = destinatarios[0];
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
        detalle: { rentaContrato: k.id, anio }, creadoPor: usuario?.usuarioId || null, vigenciaSegundos,
      });
    } catch (e) {
      if (e?.yaPagado) throw new ErrorRenta('Ese cliente ya pagó el link: la renta quedará pagada al confirmarse el pago.', 409);
      throw e;
    }

    const x = await enTransaccion(async (c) => {
      const { rows: [y] } = await c.query(
        `UPDATE renta_contrato SET estado = 'link_enviado', precio_neto = $2, pago_flow_id = $3, link_enviado_at = now(),
                link_creando_at = NULL, actualizado_por = $4, updated_at = now(), precio_base = COALESCE(precio_base, $5)
          WHERE id = $1 AND estado NOT IN ('pagada', 'contratada') RETURNING *`,
        [k.id, neto, r.pago.id, nombre(usuario), base]);
      if (y) {
        await anotarEvento(c, {
          organizacionId, empresaId, anio, tipo: 'servicio', usuario,
          texto: `Link de pago por ${pesos(neto)} + IVA = ${pesos(total)} para ${destinatarios.join(', ')}${r.reutilizado ? ' (el mismo que ya estaba vigente)' : ''}`,
        });
      }
      return y;
    });
    if (!x) throw new ErrorRenta('La renta quedó contratada mientras se creaba el link: no lo mandes.', 409);
    // 21-12-2026: al cliente le llega NUESTRO link (enlacePago.js), que revisa
    // Flow al abrirlo y crea otro si Flow anuló este. Sin secreto, el de Flow.
    const enlace = enlacePagoRenta(k.id) || r.enlace;
    // El link le llega por correo (10-12-2026). Si el correo falla, el link
    // igual quedó: se avisa y se puede mandar a mano (copiar / WhatsApp).
    const correoEnviado = deps.sinCorreo === true ? false : await mandarAlCliente({
      ctx: { organizacionId, empresaId, anio }, correos: destinatarios, que: 'el link de pago', guardar: true,
      ...correoLinkPago({ anio, razonSocial: emp.razon_social, enlace, neto, alza, base, deLista: Boolean(k.precio_base), ahora }),
    });
    return {
      enlace, enlaceFlow: r.enlace, neto, total, correo: destinatarios.join(', '), reutilizado: Boolean(r.reutilizado), correoEnviado,
      mensaje: mensajeLinkPago({ anio, enlace, razonSocial: emp.razon_social, neto, alza }),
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
// EL CLIENTE ABRE EL LINK DEL CORREO · 21-12-2026 (enlacePago.js)
// ---------------------------------------------------------------------------
// Devuelve { ir: <url de Flow> } o { estado } para mostrar en /pago:
//   · ya pagada o contratada         → 'pagado' (no se le cobra otra vez);
//   · el link de Flow sigue cobrable  → ese mismo;
//   · Flow dice que se pagó           → se registra el pago y 'pagado';
//   · anulado, rechazado o vencido    → se crea otro (netoParaRenovar) sin
//     mandar correo, y se anota en el historial;
//   · cancelada o token falso         → 'invalido'.
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const MARGEN_VENCE_MS = 3600_000;

async function contratoParaPagar(id) {
  const { rows: [k] } = await pool.query(
    `SELECT rc.*, e.razon_social, e.email_corporativo, ${SQL_CLIENTE_MENSUAL} AS cliente_mensual,
            p.estado AS pago_estado, p.url AS pago_url, p.commerce_order, p.email AS pago_email, p.monto AS pago_monto,
            p.detalle AS pago_detalle, p.vence_at AS pago_vence
       FROM renta_contrato rc JOIN empresa e ON e.id = rc.empresa_id
       LEFT JOIN pago_flow p ON p.id = rc.pago_flow_id
      WHERE rc.id = $1::uuid`, [id]);
  return k || null;
}

const linkCobrable = (k) => k?.pago_estado === 'pendiente' && k.pago_url
  && (!k.pago_vence || new Date(k.pago_vence).getTime() > Date.now() + MARGEN_VENCE_MS);

export async function abrirPagoRenta(token, deps = {}) {
  const id = contratoDeToken(token);
  if (!id) return { estado: 'invalido' };
  const { pf, flow } = deps.pf && deps.flow ? deps : await flowPorDefecto();
  let k = await contratoParaPagar(id);
  if (!k || k.estado === 'cancelada') return { estado: 'invalido' };
  const asunto = `Operación Renta ${k.anio_tributario - 1} · ${k.razon_social}`;
  if (servicioContratado(k.estado)) return { estado: 'pagado', asunto };

  // 1 · El link que tiene: ¿Flow lo cobra todavía? ¿Ya lo pagó?
  if (k.commerce_order && ['pendiente', 'pagado'].includes(k.pago_estado)) {
    const f = await flow.estadoPorOrden(k.commerce_order);
    if (f.estado === 'pendiente' && linkCobrable(k)) return { ir: k.pago_url };
    if (f.estado !== 'pendiente') {
      const { pago } = await pf.registrarDesdeFlow(
        { ...f, commerceOrder: k.commerce_order, monto: f.monto ?? k.pago_monto }, { organizacionId: k.organizacion_id });
      if (pago?.estado === 'pagado') {
        await alConfirmarPagoFlow({ ...pago, origen: 'renta', detalle: pago.detalle || k.pago_detalle }, deps);
        return { estado: 'pagado', asunto };
      }
    }
  }

  // 2 · Murió (o nunca tuvo): uno nuevo, sin correo (ya está en la página).
  const base = precioBaseRenta({ precioBase: k.precio_base, clienteMensual: k.cliente_mensual });
  const neto = netoParaRenovar({ base, precioNeto: k.precio_neto, linkEnviadoAt: k.link_enviado_at, anioTributario: k.anio_tributario });
  if (!neto) return { estado: 'invalido' };
  const usuario = { usuarioId: null, nombre: 'Cliente (abrió el link del correo)' };
  try {
    const r = await linkDePago({
      organizacionId: k.organizacion_id, empresaId: k.empresa_id, anio: k.anio_tributario, precioNeto: neto,
      correo: k.pago_email || k.email_corporativo, usuario,
    }, { pf, flow, sinCorreo: true });
    if (!r.reutilizado) {
      await anotarEvento(pool, {
        organizacionId: k.organizacion_id, empresaId: k.empresa_id, anio: k.anio_tributario, tipo: 'servicio', usuario,
        texto: `El cliente abrió el link del correo y Flow ya no cobraba el anterior${k.commerce_order ? ` (orden ${k.commerce_order})` : ''}: se creó otro por ${pesos(neto)} + IVA`,
      }).catch(() => {});
    }
    return { ir: r.enlaceFlow };
  } catch (e) {
    if (/ya pagó/i.test(e?.message || '')) return { estado: 'pagado', asunto };
    // Dos clics a la vez: el otro lo está creando. Se espera y se manda a ese.
    if (/Ya se está creando/.test(e?.message || '')) {
      for (let i = 0; i < 4; i++) {
        await esperar(deps.esperaMs ?? 1500);
        k = await contratoParaPagar(id);
        if (linkCobrable(k)) return { ir: k.pago_url };
      }
    }
    throw e;
  }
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
  // El formulario y la reunión, en un correo aparte de la factura (10-12-2026).
  // La respuesta a Flow (y la página que ve el cliente al pagar) espera esto:
  // como mucho 5 segundos; si el correo tarda más, sigue saliendo por detrás.
  if (r?.recien) {
    const bienvenida = mandarBienvenida({ organizacionId: r.k.organizacion_id, empresaId: r.k.empresa_id, anio: r.k.anio_tributario }).catch(() => {});
    await Promise.race([bienvenida, new Promise((listo) => { const t = setTimeout(listo, 5000); t.unref?.(); })]);
  }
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

/**
 * Un pago que registró el equipo (10-12-2026: transferencia u otro medio):
 * queda «contratada», a mano, CON fecha de pago. Es lo único fuera de Flow que
 * lleva factura: «Marcar contratada» sola (la lista, incluida en el plan) no.
 */
export const pagoRegistrado = (k) => k?.estado === 'contratada' && k?.via === 'manual' && Boolean(k?.pagado_at);

const conQuePago = (k) => (k?.medio_pago === 'otro' ? 'por otro medio' : pagoRegistrado(k) ? 'por transferencia' : 'por Flow');

const textoFactura = (k, rut, neto) => [
  `Razón social: ${k.razon_social}`, `RUT: ${formatRut(rut)}`, `Correo: ${correosDe(k.email_corporativo)[0] || '—'}`,
  `Monto: ${pesos(neto)} neto + IVA = ${pesos(totalConIva(neto))} (ya pagado ${conQuePago(k)})`,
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

    // SIN PAGO CONFIRMADO (en Flow, o la transferencia que registró el equipo), NO HAY FACTURA.
    if (k.pago_estado !== 'pagado' && !pagoRegistrado(k)) {
      await aTareaManual(id, { estado: 'tarea_manual', motivo: 'no hay un pago confirmado en Flow ni una transferencia registrada' });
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
    const pagada = (await pagarConFlow(id, deps)) || (await pagarConBanco(id, deps));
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
      texto: `Factura N° ${folio} ${automatica ? 'emitida' : 'anotada a mano'}${correoEnviado ? ' y enviada al cliente por el SII' : ''}${cobro ? '' : '. No quedó su cobro en el CRM: revisar en Cobranza'}`,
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

/**
 * Lo mismo con el abono de la cartola que registró el equipo (10-12-2026): el
 * abono queda ligado a la factura de la renta (conciliado) y la factura PAGADA,
 * con la misma aprobación de Bancos. Nunca lanza: si no se puede, queda anotado
 * y se liga a mano en Bancos.
 */
export async function pagarConBanco(id, deps = {}) {
  let k = null;
  try {
    ({ rows: [k] } = await pool.query(
      `SELECT rc.organizacion_id, rc.empresa_id, rc.anio_tributario, rc.movimiento_id, rc.doc_folio,
              m.estado AS mov_estado, m.abono::float8 AS abono,
              c.id AS cobro_id, c.estado AS cobro_estado
         FROM renta_contrato rc
         JOIN movimientos_bancarios m ON m.id = rc.movimiento_id
         LEFT JOIN LATERAL (SELECT c.id, c.estado FROM cobro_mensual c WHERE TRIM(c.folio) = TRIM(rc.doc_folio)
                  AND c.organizacion_id IS NOT DISTINCT FROM rc.organizacion_id ORDER BY c.created_at DESC LIMIT 1) c ON true
        WHERE rc.id = $1 AND rc.doc_folio IS NOT NULL`, [id]));
    if (!k) return false;
    const ctx = { organizacionId: k.organizacion_id, empresaId: k.empresa_id, anio: k.anio_tributario };
    if (k.mov_estado !== 'PENDIENTE' || !k.cobro_id || k.cobro_estado !== 'PENDIENTE_PAGO') {
      const por = k.mov_estado !== 'PENDIENTE' ? 'el abono ya estaba conciliado' : !k.cobro_id ? 'la factura no está en Cobranza' : `la factura está ${String(k.cobro_estado).toLowerCase()}`;
      await anotarEvento(pool, { ...ctx, tipo: 'factura', texto: `El abono no se ligó solo a la factura N° ${k.doc_folio} (${por}): revisar en Bancos` });
      return false;
    }
    const aprobar = deps.aprobar || (await import('../flow/pagosFlow.js')).aprobar;
    await aprobar({
      organizacionId: k.organizacion_id, usuario: { id: null, nombre: 'Sistema · Operación Renta (pago registrado)' },
      origen: 'banco', id: k.movimiento_id, aplicaciones: [{ cobroId: k.cobro_id, monto: Math.round(k.abono) }],
      via: 'manual', confianza: 'exacta', nota: `Operación Renta ${k.anio_tributario - 1}: el abono paga la factura N° ${k.doc_folio}.`,
    });
    await anotarEvento(pool, { ...ctx, tipo: 'factura', texto: `Factura N° ${k.doc_folio} marcada PAGADA con el abono de la cartola (ligado en Bancos)` });
    return true;
  } catch (e) {
    console.warn(`⚠️ [RENTA] ${id}: el abono no quedó ligado solo:`, e.message);
    if (k) {
      await anotarEvento(pool, { organizacionId: k.organizacion_id, empresaId: k.empresa_id, anio: k.anio_tributario, tipo: 'factura',
        texto: `El abono no se ligó solo a la factura N° ${k.doc_folio}: ${String(e.message).slice(0, 200)}. Ligarlo a mano en Bancos` }).catch(() => {});
    }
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
    `SELECT id, estado, via, pagado_at, doc_estado FROM renta_contrato WHERE empresa_id = $1 AND anio_tributario = $2 AND organizacion_id IS NOT DISTINCT FROM $3::uuid`,
    [empresaId, anio, organizacionId || null]);
  if (!k || (k.estado !== 'pagada' && !pagoRegistrado(k))) throw new ErrorRenta('Solo una renta pagada lleva factura.', 409);
  if (!['error', 'tarea_manual'].includes(k.doc_estado)) throw new ErrorRenta('Esta factura no está esperando un folio.', 409);
  await registrarFolio(k.id, f, { usuario });
  return { pagada: (await pagarConFlow(k.id, deps)) || (await pagarConBanco(k.id, deps)) };
}

// ---------------------------------------------------------------------------
// EL FLUJO POR CORREO · 10-12-2026
// ---------------------------------------------------------------------------
// link de pago por correo → paga (Flow o transferencia) → contratada + factura
// (la manda el SII) + correo de bienvenida (formulario + reunión) → si en una
// semana no envía el formulario, se insiste (utils/insistenciaRenta.js).
// Reglas y textos: lib/rentaServicio.js.

/** Para las pruebas: reemplaza el envío real (qa/casos/renta-servicio-api.test.mjs). */
export const envioCliente = { fn: null };

const enlaceReunion = () => {
  const u = String(process.env.RENTA_LINK_REUNION || '').trim();
  return /^https:\/\/\S+$/.test(u) ? u : null;
};

/**
 * Le manda un correo al cliente y lo deja en el historial (si salió o por qué
 * no). Nunca lanza: devuelve true si salió.
 * `guardar`: deja el texto en Enviados (24-12-2026: el del link de pago se abría
 * vacío). Solo para los que NO llevan la clave de acceso del cliente.
 */
async function mandarAlCliente({ ctx, correos, asunto, cuerpo, que, historial = null, tipo = 'servicio', usuario = null, guardar = false }) {
  const para = correosDe(correos.join(' '));
  try {
    if (!para.length) throw new Error('no tiene un correo válido en la ficha');
    const opciones = {
      to: para.join(', '), subject: asunto, html: cuerpo,
      tipo: 'sistema', registro: { tipo: 'sistema', organizacionId: ctx.organizacionId || null, empresaId: ctx.empresaId, guardarCuerpo: guardar },
    };
    if (envioCliente.fn) await envioCliente.fn(opciones);
    else await (await import('../../utils/mailer.js')).enviarCorreo(opciones);
    await anotarEvento(pool, { ...ctx, tipo, usuario,
      texto: `${historial || `Se le mandó ${que} por correo`} a ${para.join(', ')}` }).catch(() => {});
    return true;
  } catch (e) {
    console.warn(`⚠️ [RENTA] No salió ${que} (${ctx.empresaId}):`, e.message);
    await anotarEvento(pool, { ...ctx, tipo: 'servicio', usuario,
      texto: `No se pudo mandar ${que} por correo: ${String(e.message).slice(0, 200)}` }).catch(() => {});
    return false;
  }
}

// ---------------------------------------------------------------------------
// «¿NO TIENES TU CLAVE?» · 21-12-2026
// ---------------------------------------------------------------------------
// Construcciones y Remodelaciones S.V pagó por transferencia y escribió pidiendo
// la clave: desde el 16-12 sin clave no se entra, y a quien se marcó contratada
// a mano (o pagó antes del 10-12) nunca le llegó. Desde el formulario la pide y
// le llega SOLO al correo de la ficha del CRM (nunca a uno que escriba), con el
// link que entra directo. Solo si tiene una renta pagada o contratada.
// Como mucho una por minuto y 3 por hora por empresa (más el límite por IP de la ruta).
const pedidosClave = new Map();
export const _reiniciarPedidosClave = () => pedidosClave.clear();

export async function mandarClaveAcceso({ empresaId, ahora = Date.now() }) {
  const previos = (pedidosClave.get(empresaId) || []).filter((t) => ahora - t < HORA_MS);
  if (previos.length && ahora - previos.at(-1) < 60_000) return { estado: 'espera' };
  if (previos.length >= 3) return { estado: 'bloqueado' };
  const { rows: [k] } = await pool.query(
    `SELECT rc.anio_tributario, rc.organizacion_id, e.razon_social, e.email_corporativo, e.rut_encrypted
       FROM renta_contrato rc JOIN empresa e ON e.id = rc.empresa_id
      WHERE rc.empresa_id = $1 AND rc.estado IN ('pagada', 'contratada')
      ORDER BY rc.anio_tributario DESC LIMIT 1`, [empresaId]);
  if (!k) return { estado: 'sin_pago' };
  const correos = correosDe(k.email_corporativo);
  if (!correos.length) return { estado: 'sin_correo' };
  const anio = k.anio_tributario;
  const clave = await claveAccesoDe(pool, { empresaId, anio });
  pedidosClave.set(empresaId, [...previos, ahora]);
  const ok = await mandarAlCliente({
    ctx: { organizacionId: k.organizacion_id, empresaId, anio }, correos, que: 'su clave de acceso',
    historial: 'Pidió su clave desde el formulario: se le mandó por correo',
    ...correoRecordatorio({ tipo: 'formulario', anio, razonSocial: k.razon_social, enlace: enlaceFormularioRut(rutLegible(k.rut_encrypted), clave), clave }),
  });
  return ok ? { estado: 'ok', correos } : { estado: 'error' };
}

/** ¿Cuándo recibió la bienvenida? null si nunca. */
async function bienvenidaDe(empresaId, anio) {
  const { rows: [b] } = await pool.query(
    `SELECT created_at FROM renta_evento WHERE empresa_id = $1 AND anio_tributario = $2 AND tipo = 'servicio' AND texto LIKE $3
      ORDER BY created_at DESC LIMIT 1`, [empresaId, anio, `${MARCA_BIENVENIDA}%`]);
  return b?.created_at || null;
}

/**
 * El correo con el link del formulario y el de la reunión. Una sola vez
 * (salvo `reenviar`, el botón del equipo), y solo con la renta contratada y
 * sin formulario enviado.
 */
export async function mandarBienvenida({ organizacionId, empresaId, anio, usuario = null, reenviar = false, facturaAparte = true }) {
  const { rows: [x] } = await pool.query(
    `SELECT e.razon_social, e.rut_encrypted, e.email_corporativo, e.es_prueba, rc.estado,
            EXISTS (SELECT 1 FROM renta_formulario f WHERE f.empresa_id = e.id AND f.anio_tributario = $2) AS envio_formulario
       FROM empresa e LEFT JOIN renta_contrato rc ON rc.empresa_id = e.id AND rc.anio_tributario = $2
      WHERE e.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $3::uuid`, [empresaId, anio, organizacionId || null]);
  if (!x) throw new ErrorRenta('Esa empresa no existe.', 404);
  if (!servicioContratado(x.estado)) throw new ErrorRenta('La renta de esta empresa no está contratada.', 409);
  if (x.es_prueba) throw new ErrorRenta('Es una empresa de prueba: no se le escribe.', 409);
  if (x.envio_formulario) throw new ErrorRenta('Ya envió el formulario: no hace falta.', 409);
  if (!reenviar && await bienvenidaDe(empresaId, anio)) return { enviado: false, yaEnviada: true };
  const rut = decrypt(x.rut_encrypted);
  const correos = correosDe(x.email_corporativo);
  const clave = await claveAccesoDe(pool, { empresaId, anio });
  const enviado = await mandarAlCliente({
    ctx: { organizacionId, empresaId, anio }, correos, usuario, que: 'el correo de bienvenida',
    historial: `${MARCA_BIENVENIDA}${reenviar ? ' (reenviado)' : ''}: link del formulario${enlaceReunion() ? ' y de la reunión' : ''}`,
    ...correoBienvenida({ anio, razonSocial: x.razon_social, enlaceFormulario: enlaceFormularioRut(rut, clave), enlaceReunion: enlaceReunion(), facturaAparte, clave }),
  });
  if (!enviado) throw new ErrorRenta('No salió el correo de bienvenida: revisa el correo de la ficha y el historial.', 502);
  return { enviado: true, correos };
}

/**
 * «Ver correos» (11-12-2026): lo que le llegó al cliente de la renta, tal cual
 * salió (el cuerpo guardado en correo_envio, con la clave y los links), con
 * fecha, a quién y si salió. «Le mandé la clave y no veo nada»: el correo sale
 * por Resend, no por Gmail, así que no queda en «Enviados» de nadie; acá sí.
 * Entra la factura de la renta (mismo folio) aunque el robot no anote la empresa.
 */
//
// El cuerpo de la bienvenida NO se guarda en correo_envio (lleva la clave y
// «Enviados» lo abre cualquier administrador: ver registrarSalida en
// mensajes_facturador_masivo.mjs). Se rearma aquí con la misma plantilla y la
// clave de la renta, y la pantalla dice que es una reconstrucción.
export async function correosDeRenta({ organizacionId, empresaId, anio }) {
  const { rows: [x] } = await pool.query(
    `SELECT e.email_corporativo, e.razon_social, e.rut_encrypted, rc.doc_folio, rc.acceso_encrypted,
            EXISTS (SELECT 1 FROM renta_evento ev WHERE ev.empresa_id = e.id AND ev.anio_tributario = $2
                     AND ev.tipo = 'pago' AND ev.texto LIKE '%que ya existía%') AS factura_existia
       FROM empresa e LEFT JOIN renta_contrato rc ON rc.empresa_id = e.id AND rc.anio_tributario = $2
      WHERE e.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $3::uuid`, [empresaId, anio, organizacionId || null]);
  if (!x) throw new ErrorRenta('Esa empresa no existe.', 404);
  const folio = x.doc_folio ? String(x.doc_folio).trim() : null;
  const { rows } = await pool.query(
    `SELECT id, created_at, destinatario, asunto_final, cuerpo_final, estado, motivo
       FROM correo_envio
      WHERE COALESCE(es_prueba, false) = false
        AND created_at >= now() - interval '400 days'
        AND (empresa_id = $1 OR ($2::text IS NOT NULL AND TRIM(folio) = $2 AND lower(destinatario) = ANY($3::text[])))
        AND (asunto_final ILIKE '%renta%' OR ($2::text IS NOT NULL AND TRIM(folio) = $2))
      ORDER BY created_at DESC LIMIT 30`, [empresaId, folio, correosDe(x.email_corporativo)]);
  // La bienvenida se reconoce por su asunto (el de correoBienvenida para este año).
  const asuntoBienvenida = correoBienvenida({ anio, razonSocial: x.razon_social, enlaceFormulario: '' }).asunto;
  let bienvenidaHtml;
  const rearmarBienvenida = () => {
    if (bienvenidaHtml === undefined) {
      const clave = x.acceso_encrypted ? decrypt(x.acceso_encrypted) : null;
      bienvenidaHtml = correoBienvenida({
        anio, razonSocial: x.razon_social, enlaceFormulario: enlaceFormularioRut(decrypt(x.rut_encrypted), clave),
        enlaceReunion: enlaceReunion(), facturaAparte: !x.factura_existia, clave,
      }).cuerpo;
    }
    return bienvenidaHtml;
  };
  return {
    correos: rows.map((r) => {
      const rearmado = !r.cuerpo_final && r.asunto_final === asuntoBienvenida;
      return {
        id: r.id, fecha: r.created_at, para: r.destinatario, asunto: r.asunto_final || '(sin asunto)',
        html: r.cuerpo_final || (rearmado ? rearmarBienvenida() : null), reconstruido: rearmado,
        estado: r.estado, motivo: r.motivo || null,
      };
    }),
  };
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Abonos de la cartola que pueden ser el pago de la renta de esta empresa:
 * sin conciliar, de los últimos 120 días, sin otra renta ligada. Primero los
 * que nombran a la empresa y los que calzan con el precio.
 */
export async function abonosParaRenta({ organizacionId, empresaId, anio }) {
  const { empresaPropia } = await import('../flow/pagosFlow.js');
  const propia = await empresaPropia(organizacionId);
  if (!propia) return { abonos: [], sinCartola: true };
  const { rows: [e] } = await pool.query(
    `SELECT e.razon_social, rc.precio_neto, rc.precio_base, ant.precio_neto AS anterior, ${SQL_CLIENTE_MENSUAL} AS cliente_mensual
       FROM empresa e
       LEFT JOIN renta_contrato rc ON rc.empresa_id = e.id AND rc.anio_tributario = $2
       LEFT JOIN LATERAL (SELECT x.precio_neto FROM renta_contrato x WHERE x.empresa_id = e.id AND x.anio_tributario < $2
                             AND x.precio_neto IS NOT NULL ORDER BY x.anio_tributario DESC LIMIT 1) ant ON true
      WHERE e.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $3::uuid`, [empresaId, anio, organizacionId || null]);
  if (!e) throw new ErrorRenta('Esa empresa no existe.', 404);
  const { rows } = await pool.query(
    `SELECT m.id, to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.abono::float8 AS abono, m.descripcion, m.documento
       FROM movimientos_bancarios m
      WHERE m.empresa_id = $1 AND m.estado = 'PENDIENTE' AND m.abono >= 1000
        AND m.fecha >= CURRENT_DATE - 120
        AND NOT EXISTS (SELECT 1 FROM renta_contrato rc WHERE rc.movimiento_id = m.id)
      ORDER BY m.fecha DESC LIMIT 400`, [propia.id]);
  const base = precioBaseRenta({ precioBase: e.precio_base, clienteMensual: e.cliente_mensual });
  const precio = Number(e.precio_neto || (base ? null : e.anterior)) || null;
  // Con lista de precios, el abono calza con el precio del mes en que llegó.
  const calza = (m) => [precio, precioRentaDelMes(base, m.fecha, anio)]
    .some((p) => p && totalConIva(p) === Math.round(m.abono));
  const abonos = rows.map((m) => ({
    ...m, neto: netoDeTotal(m.abono),
    nombra: glosaNombraA(m.descripcion, e.razon_social),
    calzaPrecio: calza(m),
  })).filter((m) => m.neto && (m.nombra || m.calzaPrecio))
    .sort((a, b) => (b.nombra - a.nombra) || (b.calzaPrecio - a.calzaPrecio) || b.fecha.localeCompare(a.fecha))
    .slice(0, 20);
  return { abonos };
}

/**
 * «Registrar pago» (10-12-2026): lo registra el equipo y queda dicho CON QUÉ
 * pagó y CON QUÉ FACTURA.
 *   · medio: 'transferencia' (idealmente con el abono de la cartola: la fecha
 *     y el monto salen de ahí) u 'otro' (efectivo, cheque…: con nota).
 *   · folio: si ya tenía una factura emitida, se usa esa; si no, sale sola.
 * Queda contratada CON fecha de pago y, si hay abono y factura, el abono queda
 * ligado a la factura (conciliado) y la factura PAGADA. Si se pide, la bienvenida.
 */
export async function registrarPago({
  organizacionId, empresaId, anio, precioNeto = null, fecha = null, medio = 'transferencia', movimientoId = null,
  folio = null, nota = null, bienvenida = true, usuario,
}, deps = {}) {
  if (!['transferencia', 'otro'].includes(medio)) throw new ErrorRenta('Medio de pago desconocido.');
  if (movimientoId && medio !== 'transferencia') throw new ErrorRenta('Un abono de la cartola es una transferencia.');
  if (movimientoId && !ES_UUID.test(String(movimientoId))) throw new ErrorRenta('Ese abono no existe.', 404);
  const f = folio === null || folio === undefined || String(folio).trim() === '' ? null : String(folio).trim();
  if (f !== null && !/^\d{1,10}$/.test(f)) throw new ErrorRenta('El folio de la factura son solo números.');
  const texto = String(nota || '').trim().slice(0, 500) || null;
  if (medio === 'otro' && !texto) throw new ErrorRenta('Cuenta en la nota cómo pagó (efectivo, cheque…).');
  const hoy = new Date().toLocaleDateString('sv-SE');

  const r = await enTransaccion(async (c) => {
    const { rows: [emp] } = await c.query(
      `SELECT es_prueba, rut_encrypted FROM empresa WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [empresaId, organizacionId || null]);
    if (!emp) throw new ErrorRenta('Esa empresa no existe.', 404);
    if (emp.es_prueba) throw new ErrorRenta('Es una empresa de prueba: no se le factura.', 409);
    if (!f && !decrypt(emp.rut_encrypted)) throw new ErrorRenta('La empresa no tiene RUT en la ficha: complétalo para que salga la factura.', 409);
    const k = await contratoBloqueado(c, { organizacionId, empresaId, anio });
    if (k.estado === 'pagada') throw new ErrorRenta('Ya pagó por Flow: no registres otro pago.', 409);
    if (pagoRegistrado(k)) throw new ErrorRenta('Esta renta ya tiene un pago registrado.', 409);
    if (k.doc_estado !== 'no_aplica') throw new ErrorRenta('Esta renta ya tiene una factura en curso.', 409);

    // El abono: la fecha y el monto los dice la cartola.
    let mov = null;
    if (movimientoId) {
      const propia = await (deps.empresaPropia || (await import('../flow/pagosFlow.js')).empresaPropia)(organizacionId, c);
      ({ rows: [mov] } = await c.query(
        `SELECT id, estado, abono::float8 AS abono, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion
           FROM movimientos_bancarios WHERE id = $1 AND empresa_id = $2 FOR UPDATE`, [movimientoId, propia?.id || null]));
      if (!mov) throw new ErrorRenta('Ese abono no está en la cartola de la oficina.', 404);
      if (mov.estado !== 'PENDIENTE') throw new ErrorRenta('Ese abono ya está conciliado o ignorado en Bancos.', 409);
      const { rows: [otra] } = await c.query(
        `SELECT e.razon_social FROM renta_contrato rc JOIN empresa e ON e.id = rc.empresa_id WHERE rc.movimiento_id = $1 AND rc.id <> $2`, [mov.id, k.id]);
      if (otra) throw new ErrorRenta(`Ese abono ya pagó la renta de ${otra.razon_social}.`, 409);
    }

    // La factura que ya existía: de esta empresa y sin anular.
    let cobro = null;
    if (f) {
      ({ rows: [cobro] } = await c.query(
        `SELECT id, estado, monto_facturado::float8 AS neto FROM cobro_mensual
          WHERE TRIM(folio) = $1 AND empresa_id = $2 AND organizacion_id IS NOT DISTINCT FROM $3::uuid
          ORDER BY created_at DESC LIMIT 1`, [f, empresaId, organizacionId || null]));
      if (!cobro) throw new ErrorRenta(`La factura N° ${f} no es de esta empresa (o no está en Cobranza).`, 404);
      if (['ANULADA', 'ANULADO'].includes(String(cobro.estado).toUpperCase())) throw new ErrorRenta(`La factura N° ${f} está anulada.`, 409);
    }

    // El precio: el que escribió el equipo; si no, el del abono o la factura.
    const neto = leerPrecioNeto(precioNeto) || (mov ? netoDeTotal(mov.abono) : null) || (cobro ? leerPrecioNeto(Math.round(cobro.neto)) : null);
    if (!neto) throw new ErrorRenta('Escribe el precio neto que pagó (desde $1.000).');
    if (mov && totalConIva(neto) !== Math.round(mov.abono)) {
      throw new ErrorRenta(`El abono es de ${pesos(mov.abono)} y la renta de ${pesos(neto)} + IVA = ${pesos(totalConIva(neto))}: no calzan.`, 409);
    }
    if (cobro && Math.round(cobro.neto) !== neto) {
      throw new ErrorRenta(`La factura N° ${f} es por ${pesos(cobro.neto)} neto y la renta por ${pesos(neto)}: no calzan.`, 409);
    }
    const dia = mov ? mov.fecha : (fecha ? String(fecha) : hoy);
    if (!FECHA.test(dia) || Number.isNaN(Date.parse(`${dia}T12:00:00`))) throw new ErrorRenta('La fecha del pago no es válida.');
    if (dia > hoy) throw new ErrorRenta('La fecha del pago no puede ser futura.');

    const aviso = avisoLink(await linkVivo(c, k));
    const { rows: [x] } = await c.query(
      `UPDATE renta_contrato SET estado = 'contratada', via = 'manual', medio_pago = $2, movimiento_id = $3, precio_neto = $4,
              pagado_at = $5::date + time '12:00', contratada_at = COALESCE(contratada_at, now()), nota = COALESCE($6, nota),
              doc_estado = 'pendiente', actualizado_por = $7, updated_at = now()
        WHERE id = $1 RETURNING *`, [k.id, medio, mov?.id || null, neto, dia, texto, nombre(usuario)]);
    await sincronizarFicha(c, empresaId, anio, true);
    const conQue = medio === 'otro' ? 'por otro medio' : mov ? `por transferencia (abono «${mov.descripcion}» de la cartola)` : 'por transferencia (todavía sin el abono de la cartola)';
    await anotarEvento(c, {
      organizacionId, empresaId, anio, tipo: 'pago', usuario,
      texto: `Pagó ${pesos(totalConIva(neto))} (${pesos(neto)} + IVA) ${conQue} el ${dia.split('-').reverse().join('-')}: renta contratada. ${f ? `Factura: la N° ${f}, que ya existía` : 'La factura sale sola'}${!mov && medio === 'transferencia' ? '; el abono se liga a mano en Bancos' : ''}${texto ? `. ${texto}` : ''}${aviso ? `. ${aviso}` : ''}`,
    });
    return { contrato: x, aviso, neto };
  });

  let pagada = false;
  if (f) {
    await registrarFolio(r.contrato.id, f, { usuario });
    pagada = await pagarConBanco(r.contrato.id, deps);
  } else {
    programarFactura(r.contrato.id);
  }
  let bienvenidaEnviada = false;
  let bienvenidaCorreos = [];
  let bienvenidaError = null;
  if (bienvenida) {
    // Pagó primero: NO le llega el link de pago, solo «recibimos tu pago» y el
    // formulario. Si la factura ya la tenía, no se le anuncia otra.
    // La pantalla dice si salió y a quién (11-12-2026): antes no decía nada.
    const b = await mandarBienvenida({ organizacionId, empresaId, anio, facturaAparte: !f, usuario })
      .catch((e) => ({ error: e.message }));
    bienvenidaEnviada = Boolean(b.enviado || b.yaEnviada);
    bienvenidaCorreos = b.correos || [];
    bienvenidaError = b.error || null;
  }
  const { neto } = r;
  return { contrato: r.contrato, aviso: r.aviso, neto, total: totalConIva(neto), facturaPagada: pagada, bienvenidaEnviada, bienvenidaCorreos, bienvenidaError };
}

// ---------------------------------------------------------------------------
// LAS ETAPAS DE LA DECLARACIÓN · 10-12-2026
// ---------------------------------------------------------------------------
/** El equipo marca en qué va; si quiere, el cliente recibe un correo. */
export async function cambiarEtapa({ organizacionId, empresaId, anio, etapa, mensaje = null, avisar = true, usuario }) {
  const e = etapaRenta(etapa);
  if (!e) throw new ErrorRenta('Etapa desconocida.');
  const nota = String(mensaje || '').trim().slice(0, 1500) || null;
  const x = await enTransaccion(async (c) => {
    const { rows: [emp] } = await c.query(
      `SELECT razon_social, email_corporativo, es_prueba FROM empresa WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
      [empresaId, organizacionId || null]);
    if (!emp) throw new ErrorRenta('Esa empresa no existe.', 404);
    const k = await contratoBloqueado(c, { organizacionId, empresaId, anio });
    if (!servicioContratado(k.estado)) throw new ErrorRenta('La renta de esta empresa no está contratada.', 409);
    if (k.etapa === etapa) throw new ErrorRenta(`Ya está en «${e.label}».`, 409);
    await c.query(`UPDATE renta_contrato SET etapa = $2, etapa_at = now(), actualizado_por = $3, updated_at = now() WHERE id = $1`,
      [k.id, etapa, nombre(usuario)]);
    await anotarEvento(c, { organizacionId, empresaId, anio, tipo: 'servicio', usuario, texto: `Etapa: ${e.label}${nota ? ` · ${nota}` : ''}` });
    return emp;
  });
  let avisado = false;
  if (avisar && !x.es_prueba) {
    avisado = await mandarAlCliente({
      ctx: { organizacionId, empresaId, anio }, correos: correosDe(x.email_corporativo), usuario,
      guardar: true, que: `el aviso de la etapa «${e.label}»`, historial: `Aviso al cliente: etapa «${e.label}»`,
      ...correoEtapa({ anio, razonSocial: x.razon_social, etapa, mensaje: nota }),
    });
  }
  return { etapa, avisado };
}

/**
 * La insistencia de la semana: a quien recibió la bienvenida, tiene la renta
 * contratada y no ha enviado el formulario. Cada 7 días, como mucho 3 veces,
 * como mucho INSISTENCIA.porCorrida por pasada (el cupo de Resend).
 */
export async function insistirFormularios({ anio = anioTributarioActual(), ahora = new Date() } = {}) {
  const { rows } = await pool.query(
    `SELECT rc.organizacion_id, rc.empresa_id, rc.estado, e.razon_social, e.rut_encrypted, e.email_corporativo AS correo,
            b.bienvenida_at, u.ultimo_at, COALESCE(i.n, 0)::int AS insistencias
       FROM renta_contrato rc
       JOIN empresa e ON e.id = rc.empresa_id AND e.es_prueba IS NOT TRUE
       JOIN LATERAL (SELECT max(created_at) AS bienvenida_at FROM renta_evento
                      WHERE empresa_id = rc.empresa_id AND anio_tributario = rc.anio_tributario
                        AND tipo = 'servicio' AND texto LIKE $2) b ON b.bienvenida_at IS NOT NULL
       LEFT JOIN LATERAL (SELECT max(created_at) AS ultimo_at FROM renta_evento
                      WHERE empresa_id = rc.empresa_id AND anio_tributario = rc.anio_tributario AND tipo = 'recordatorio') u ON true
       LEFT JOIN LATERAL (SELECT count(*) AS n FROM renta_evento
                      WHERE empresa_id = rc.empresa_id AND anio_tributario = rc.anio_tributario
                        AND tipo = 'recordatorio' AND texto LIKE $3) i ON true
      WHERE rc.anio_tributario = $1 AND rc.estado IN ('pagada', 'contratada')
        AND NOT EXISTS (SELECT 1 FROM renta_formulario f WHERE f.empresa_id = rc.empresa_id AND f.anio_tributario = rc.anio_tributario)
      ORDER BY b.bienvenida_at`, [anio, `${MARCA_BIENVENIDA}%`, `${MARCA_INSISTENCIA}%`]);
  const toca = rows.filter((x) => !motivoSinInsistir({
    servicio: x.estado, version: null, correo: x.correo, bienvenidaAt: x.bienvenida_at,
    ultimoContactoAt: [x.bienvenida_at, x.ultimo_at].filter(Boolean).map((d) => new Date(d)).sort((a, b) => b - a)[0],
    insistencias: x.insistencias,
  }, ahora)).slice(0, INSISTENCIA.porCorrida);
  const enviados = []; const fallidos = [];
  for (const x of toca) {
    const numero = x.insistencias + 1;
    const clave = await claveAccesoDe(pool, { empresaId: x.empresa_id, anio });
    const ok = await mandarAlCliente({
      ctx: { organizacionId: x.organizacion_id, empresaId: x.empresa_id, anio }, correos: correosDe(x.correo),
      tipo: 'recordatorio', que: `la insistencia ${numero}/${INSISTENCIA.maximo} del formulario`,
      historial: `${MARCA_INSISTENCIA} ${numero}/${INSISTENCIA.maximo}: completar el formulario`,
      ...correoInsistencia({ anio, razonSocial: x.razon_social, enlace: enlaceFormularioRut(decrypt(x.rut_encrypted), clave), numero, clave }),
    });
    (ok ? enviados : fallidos).push(x.razon_social);
  }
  return { candidatas: rows.length, enviados, fallidos };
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
            (f.version IS NOT NULL AND f.sin_cuenta) AS falta_cuenta,
            COALESCE(a.n, 0)::int AS aperturas, a.primera AS abierto_at,
            h.tipo AS ultimo_tipo, h.texto AS ultimo_texto, h.created_at AS ultimo_at,
            rc.id AS contrato_id, rc.estado AS contrato_estado, rc.via, rc.precio_neto, rc.precio_base, rc.link_enviado_at, rc.pagado_at, rc.contratada_at,
            rc.doc_estado, rc.doc_folio, rc.doc_error, rc.etapa, rc.medio_pago,
            CASE WHEN rc.estado IN ('pagada', 'contratada') THEN rc.acceso_encrypted END AS acceso_encrypted,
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
            SELECT version, created_at, revisado_at, revisado_por, datos->'datosBancarios' IS NULL AS sin_cuenta FROM renta_formulario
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
  return rows.map(({ rut_encrypted, acceso_encrypted, contrato_renta, cliente_mensual, contrato_estado, contrato_id, precio_anterior, precio_base, ...c }) => {
    const base = precioBaseRenta({ precioBase: precio_base, clienteMensual: cliente_mensual });
    const servicio = estadoServicio({ estado: contrato_estado === 'cancelada' ? null : contrato_estado, contratoRentaFicha: contrato_renta === true && !contrato_estado });
    const rut = rutLegible(rut_encrypted);
    const clave = acceso_encrypted ? decrypt(acceso_encrypted) : null;
    // 21-12-2026: con el link enviado, el que se copia y se recuerda es el
    // nuestro: sirve aunque Flow haya anulado el suyo (enlacePago.js).
    if (contrato_estado === 'link_enviado') c.link_url = enlacePagoRenta(contrato_id) || c.link_url;
    return {
      ...c, precio_base: base, precio_de_lista: Boolean(precio_base), rut, clienteMensual: cliente_mensual, servicio,
      // 16-12-2026: sin clave el cliente no entra; los botones del panel mandan el link con la suya.
      linkCliente: clave && rut ? enlaceFormularioRut(rut, clave) : null,
      grupo: grupoServicio({ estado: servicio, clienteMensual: cliente_mensual }),
      linkVigente: Boolean(c.link_url),
      // El de la lista al mes de hoy; sin lista, el de este año si ya se mandó
      // un link y si no, el pactado del año anterior.
      precioSugerido: precioRentaSugerido({ precioBase: base, precioNeto: c.precio_neto, anterior: precio_anterior, anioTributario: anio }),
    };
  });
}

// ---------------------------------------------------------------------------
// RECORDATORIOS · botón del equipo, prueba primero
// ---------------------------------------------------------------------------
/** Quiénes reciben y quiénes no (con el motivo). Lo mismo arma la vista previa y el envío. */
/** La clave que ya tiene (sin crearla). */
async function claveExistente(empresaId, anio) {
  const { rows: [k] } = await pool.query(
    `SELECT acceso_encrypted FROM renta_contrato WHERE empresa_id = $1 AND anio_tributario = $2`, [empresaId, anio]);
  return k?.acceso_encrypted ? decrypt(k.acceso_encrypted) : null;
}

/**
 * `crearClave`: solo en el envío real. La vista previa y la prueba NO crean
 * claves: una clave que el cliente no recibió lo dejaría afuera.
 */
export async function destinatariosRecordatorio({ organizacionId, anio, visibles, tipo, crearClave = false }) {
  const filas = await filasPanel({ organizacionId, anio, visibles });
  const incluidos = []; const excluidos = [];
  for (const c of filas) {
    const no = motivoSinRecordatorio(c, tipo);
    if (no) { excluidos.push({ id: c.id, razonSocial: c.razon_social, motivo: no }); continue; }
    // El del formulario va con la clave del cliente (la crea si no tenía).
    const clave = tipo !== 'formulario' ? null
      : crearClave ? await claveAccesoDe(pool, { empresaId: c.id, anio }) : await claveExistente(c.id, anio);
    incluidos.push({
      id: c.id, empresaId: c.id, razonSocial: c.razon_social, correos: correosDe(c.correo), clave,
      enlace: tipo === 'pago' ? c.link_url : enlaceFormularioRut(c.rut, clave), neto: c.precio_neto ? Number(c.precio_neto) : null,
    });
  }
  return { incluidos, excluidos };
}

// ---------------------------------------------------------------------------
// LINKS DE PAGO EN BLOQUE · 10-12-2026
// ---------------------------------------------------------------------------
// Felipe selecciona varias (o todas) en el panel y les manda el link con el
// precio de lista del mes. Es el MISMO linkDePago de la ficha, uno tras otro
// (Flow y el correo, con una pausa), en segundo plano: la pantalla mira el
// avance. Uno a la vez por organización.
const PAUSA_LINKS_MS = 800;
const bloquesLinks = new Map();
const claveBloque = (organizacionId) => organizacionId || 'sin-organizacion';

/** Quiénes de los seleccionados reciben el link (con su precio) y quiénes no (con el motivo). */
export async function destinatariosLinks({ organizacionId, anio, visibles, empresaIds, fecha = new Date() }) {
  const elegidos = new Set((Array.isArray(empresaIds) ? empresaIds : []).map(String));
  const filas = (await filasPanel({ organizacionId, anio, visibles })).filter((c) => elegidos.has(String(c.id)));
  const incluidos = []; const excluidos = [];
  for (const c of filas) {
    const no = motivoSinLinkBloque(c, { anioTributario: anio, fecha });
    if (no) { excluidos.push({ id: c.id, razonSocial: c.razon_social, motivo: no }); continue; }
    const neto = netoBloque(c, { anioTributario: anio, fecha });
    incluidos.push({
      id: c.id, empresaId: c.id, razonSocial: c.razon_social, correo: correosDe(c.correo).join(', '),
      neto, total: totalConIva(neto), base: c.precio_base ? Number(c.precio_base) : null, deLista: Boolean(c.precio_de_lista),
      // Ya tenía link: se le reenvía (el mismo si Flow lo tiene vivo, si no uno nuevo).
      reenvio: c.servicio === 'link_enviado',
    });
  }
  return { incluidos, excluidos };
}

/** El avance del último envío en bloque de la organización (null si no hubo). */
export const progresoLinks = (organizacionId) => {
  const e = bloquesLinks.get(claveBloque(organizacionId));
  return e ? { ...e, enviados: [...e.enviados], fallidos: [...e.fallidos] } : null;
};

/**
 * Lanza el envío. Devuelve el avance inicial; sigue solo. `deps` va directo a
 * linkDePago (pruebas: Flow simulado) y `deps.esperar` espera a que termine.
 */
export async function lanzarLinks({ organizacionId, anio, visibles, empresaIds, usuario }, deps = {}) {
  const clave = claveBloque(organizacionId);
  if (bloquesLinks.get(clave)?.activo) throw new ErrorRenta('Ya se están enviando links: espera a que termine.', 409);
  const { incluidos } = await destinatariosLinks({ organizacionId, anio, visibles, empresaIds });
  if (!incluidos.length) throw new ErrorRenta('Ninguna de las seleccionadas puede recibir el link.');
  if (incluidos.length > MAX_LINKS_BLOQUE) throw new ErrorRenta(`Son ${incluidos.length}: manda como máximo ${MAX_LINKS_BLOQUE} por vez.`);
  const estado = {
    activo: true, anio, total: incluidos.length, hechos: 0, enviados: [], fallidos: [],
    inicio: new Date().toISOString(), fin: null, por: nombre(usuario),
  };
  bloquesLinks.set(clave, estado);
  const pausa = deps.pausaMs ?? PAUSA_LINKS_MS;
  const correr = async () => {
    for (const it of incluidos) {
      try {
        const r = await linkDePago({
          organizacionId, empresaId: it.empresaId, anio, precioNeto: it.neto, correo: it.correo, usuario,
        }, deps);
        if (r.correoEnviado) estado.enviados.push({ razonSocial: it.razonSocial, correo: r.correo, neto: r.neto });
        else estado.fallidos.push({ razonSocial: it.razonSocial, motivo: `El link quedó, pero el correo a ${r.correo} no salió: mándalo desde su ficha` });
      } catch (e) {
        estado.fallidos.push({ razonSocial: it.razonSocial, motivo: e?.message || 'Error desconocido' });
      }
      estado.hechos++;
      if (pausa && estado.hechos < estado.total) await new Promise((ok) => setTimeout(ok, pausa));
    }
    estado.activo = false;
    estado.fin = new Date().toISOString();
  };
  const corriendo = correr().catch((e) => {
    console.error('❌ [RENTA] Links en bloque:', e?.message);
    estado.activo = false; estado.fin = new Date().toISOString();
  });
  if (deps.esperar) await corriendo;
  return progresoLinks(organizacionId);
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

/**
 * El último envío de cada externa, por año (sin ficha todavía, o las ya
 * resueltas). anio null = de todos los años (15-12-2026: la externa elige el
 * año que declara, y el equipo tiene que ver también las de años atrasados).
 * 16-12-2026: puede declarar varios años; cada año es una fila aparte.
 */
export async function externasDelAnio({ organizacionId, anio, soloPendientes = false }) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (f.rut_hash, f.anio_tributario) f.id, f.rut_hash, f.rut_encrypted, f.razon_social, f.version, f.datos, f.created_at,
            f.anio_tributario, f.alta_estado, f.alta_at, f.alta_por, f.empresa_id, f.claves_encrypted IS NOT NULL AS envio_claves
       FROM renta_formulario f
      WHERE f.organizacion_id IS NOT DISTINCT FROM $1::uuid AND ($2::smallint IS NULL OR f.anio_tributario = $2)
        AND f.alta_estado IS NOT NULL
        AND ($3::boolean IS NOT TRUE OR f.alta_estado = 'por_dar_de_alta')
      ORDER BY f.rut_hash, f.anio_tributario, f.created_at DESC, f.version DESC`, [organizacionId || null, anio ?? null, soloPendientes]);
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
    // Sus envíos (de TODOS los años) pasan a la ficha, numerados después de los que ya tuviera.
    const { rows: movidos } = await c.query(
      `UPDATE renta_formulario r
          SET empresa_id = $1, alta_estado = 'dada_de_alta', alta_at = now(), alta_por = $4,
              version = r.version + COALESCE((SELECT max(x.version) FROM renta_formulario x
                                               WHERE x.empresa_id = $1 AND x.anio_tributario = r.anio_tributario), 0)
        WHERE r.rut_hash = $2 AND r.organizacion_id IS NOT DISTINCT FROM $3::uuid AND r.empresa_id IS NULL
        RETURNING r.anio_tributario, r.created_at`,
      [empresaId, f.rut_hash, organizacionId || null, nombre(usuario)]);
    if (clavesPasadas.length) {
      await quitarClavesPasadas(c, { empresaId, anio: f.anio_tributario, tipos: clavesPasadas, usuario });
    }
    // 16-12-2026: una externa puede declarar varios años; cada uno queda con su contrato y su historial.
    const ultimoEnvio = new Map();
    for (const m of movidos) {
      const antes = ultimoEnvio.get(m.anio_tributario);
      if (!antes || m.created_at > antes) ultimoEnvio.set(m.anio_tributario, m.created_at);
    }
    for (const [anio, en] of ultimoEnvio) {
      await contratoBloqueado(c, { organizacionId, empresaId, anio });
      const ctx = { organizacionId, empresaId, anio };
      await anotarEvento(c, { ...ctx, tipo: 'envio', texto: 'Envió el formulario de externas (antes de tener ficha)', en });
      await anotarEvento(c, {
        ...ctx, tipo: 'servicio', usuario,
        texto: existe ? `Ya estaba en el CRM como «${existe.razon_social}»: sus respuestas quedaron en esa ficha. Renta por contratar.`
          : `Dada de alta en el CRM desde el formulario de externas: sin plan mensual y sin F29. Renta por contratar.${clavesPasadas.length && anio === f.anio_tributario ? ` Claves del SII en la ficha: ${clavesPasadas.map(nombreClave).join(' y ')}.` : ''}`,
      });
    }
    return { empresaId, yaExistia: Boolean(existe), clavesPasadas };
  });
}

export async function descartarExterna({ organizacionId, formularioId, motivo, usuario }) {
  const m = String(motivo || '').trim().slice(0, 300);
  if (m.length < 3) throw new ErrorRenta('Escribe por qué se descarta.');
  const { rows: [f] } = await pool.query(
    `SELECT rut_hash, anio_tributario, alta_estado FROM renta_formulario WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [formularioId, organizacionId || null]);
  if (!f?.alta_estado) throw new ErrorRenta('Ese formulario no existe.', 404);
  if (f.alta_estado !== 'por_dar_de_alta') throw new ErrorRenta('Esa externa ya fue resuelta.', 409);
  // 16-12-2026: solo ESE año. Una externa puede mandar varios años (uno por
  // formulario) y descartar uno —repetido, de prueba— no borra los otros.
  await pool.query(
    `UPDATE renta_formulario SET alta_estado = 'descartada', alta_at = now(), alta_por = $3
      WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND empresa_id IS NULL
        AND anio_tributario = $4`,
    [f.rut_hash, organizacionId || null, `${nombre(usuario)}: ${m}`, f.anio_tributario]);
  return { descartada: true };
}
