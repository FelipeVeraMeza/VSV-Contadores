// OFICINA VIRTUAL · EL MÓDULO INTERNO · 20-10-2026
// ----------------------------------------------------------------------------
// Lo que hace Simple Pyme con cada expediente: seguirlo, enviarlo a MiGrup,
// subir el firmado (y con eso sale el correo final), rechazarlo, marcar la
// devolución y darlo de alta en el CRM. Además: textos de la landing, anexos,
// conversaciones del chatbot y el embudo.
//
// Todo va acotado a la organización de quien pregunta (como el resto del CRM).
// ============================================================================
import { pool } from '../../database/db.js';
import { decrypt, encrypt, generateHash } from '../../utils/crypto.js';
import {
  ETIQUETA_ESTADO, ESTADOS, planDeSolicitud, MAX_PDF_BYTES, esPdf, rutParaMostrar, canalDeUtm, pesos, fechaCorta,
} from '../../lib/ovSolicitud.js';
import { partirNombre } from '../../lib/nombrePersona.js';
import { mezclarContenido, validarValorContenido } from '../../lib/ovContenido.js';
import { enTransaccion, bloquearPorId, transicionar, actualizar, anotar, datosDe, dia, ErrorOv, tokenDe, esPrueba, esDelEquipo } from './solicitudes.js';
import { sha256 } from './contratoPdf.js';
import * as correos from './correos.js';
import { avisarEquipo } from './avisos.js';
import { agregarPlan, reabrirPlanPrincipal, darDeBajaPlan } from '../cobrosPorPlan.js';

// La huella del RUT de una prueba se arma sobre el RUT limpio, para que
// «76.123.456-7» y «761234567» den la misma (ver darDeAlta).
const cleanRutSeguro = (r) => String(r || '').replace(/[^0-9kK]/g, '').toUpperCase();

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const exigirUuid = (id) => { if (!ES_UUID.test(String(id || ''))) throw new ErrorOv('Identificador inválido.', 400); };
const quien = (u) => ({ actor: u?.nombre || 'Equipo', usuarioId: u?.usuarioId || null });

// ---------------------------------------------------------------------------
// Lista y detalle (RF-13)
// ---------------------------------------------------------------------------
export async function listar(organizacionId, { estado = null, desde = null, hasta = null, canal = null, q = null, incluirVencidas = false } = {}) {
  const filtros = ['s.organizacion_id IS NOT DISTINCT FROM $1::uuid'];
  const v = [organizacionId];
  if (estado && ESTADOS.includes(estado)) { v.push(estado); filtros.push(`s.estado = $${v.length}`); }
  if (desde && /^\d{4}-\d{2}-\d{2}$/.test(desde)) { v.push(desde); filtros.push(`s.created_at >= ($${v.length}::date::timestamp AT TIME ZONE 'America/Santiago')`); }
  if (hasta && /^\d{4}-\d{2}-\d{2}$/.test(hasta)) { v.push(hasta); filtros.push(`s.created_at < (($${v.length}::date + 1)::timestamp AT TIME ZONE 'America/Santiago')`); }
  if (!incluirVencidas) filtros.push('s.vencida_at IS NULL');
  // Los contratos que arma el equipo van en «Oficinas Virtuales», aparte de la
  // venta de la landing (14-11-2026).
  filtros.push(`s.origen = 'web'`);
  if (q && String(q).trim()) {
    v.push(`%${String(q).trim().slice(0, 80)}%`);
    filtros.push(`(s.codigo ILIKE $${v.length} OR s.correo ILIKE $${v.length} OR s.razon_social ILIKE $${v.length} OR s.rep_nombre ILIKE $${v.length})`);
  }
  const { rows } = await pool.query(
    `SELECT s.id, s.codigo, s.estado, s.correo, s.monto, s.tipo_cliente, s.razon_social, s.rep_nombre, s.utm,
            s.contrato_version, s.doc_tipo, s.doc_estado, s.doc_folio, s.migrup_estado, s.correo_resultado,
            s.created_at, s.pagado_at, s.aceptado_at, s.firmado_at, s.alta_at, s.vencida_at, s.empresa_id,
            -- Con to_jsonb: la columna llega con la migración del 12-11-2026.
            (to_jsonb(s)->>'plan_meses')::int AS plan_meses
       FROM ov_solicitud s
      WHERE ${filtros.join(' AND ')}
      ORDER BY s.created_at DESC
      LIMIT 500`, v);
  const filas = rows.map((r) => ({ ...r, plan: planDeSolicitud(r).nombre, canal: canalDeUtm(r.utm || {}), etiqueta_estado: ETIQUETA_ESTADO[r.estado] }))
    .filter((r) => !canal || r.canal === canal);
  const conteos = {};
  for (const r of filas) conteos[r.estado] = (conteos[r.estado] || 0) + 1;
  return { solicitudes: filas, conteos };
}

export async function detalle(organizacionId, id) {
  exigirUuid(id);
  const { rows: [s] } = await pool.query(
    `SELECT * FROM ov_solicitud WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, organizacionId]);
  if (!s) throw new ErrorOv('No existe esa solicitud.', 404);
  const [{ rows: eventos }, { rows: documentos }, { rows: pagos }] = await Promise.all([
    pool.query(`SELECT de, a, detalle, actor, created_at FROM ov_evento WHERE solicitud_id = $1 ORDER BY created_at, id`, [id]),
    pool.query(`SELECT id, tipo, version, contrato_version, fecha_contrato, sha256, tamano, vigente, creado_por, created_at
                  FROM ov_documento WHERE solicitud_id = $1 ORDER BY created_at DESC`, [id]),
    pool.query(`SELECT id, commerce_order, estado, revision, monto, medio, fecha_pago, cobro_id, created_at
                  FROM pago_flow WHERE id = $1 OR (detalle->>'ovSolicitud') = $2 ORDER BY created_at DESC`, [s.pago_flow_id, id]),
  ]);
  const d = datosDe(s);
  let devolucion = null;
  if (s.devolucion_datos_enc) { try { devolucion = JSON.parse(decrypt(s.devolucion_datos_enc) || 'null'); } catch { devolucion = null; } }
  if (devolucion?.rutTitular) devolucion.rutTitular = rutParaMostrar(devolucion.rutTitular);
  const { token_hash: _h, token_enc: _t, rut_empresa_enc: _r1, rep_rut_enc: _r2, devolucion_datos_enc: _d, ...resto } = s;
  return {
    solicitud: {
      ...resto,
      etiqueta_estado: ETIQUETA_ESTADO[s.estado],
      plan: planDeSolicitud(s).nombre,
      canal: canalDeUtm(s.utm || {}),
      rut_empresa: d ? rutParaMostrar(d.rutEmpresa) : null,
      rep_rut: d ? rutParaMostrar(d.repRut) : null,
      fecha_contrato: dia(s.fecha_contrato), inicio_vigencia: dia(s.inicio_vigencia), fin_vigencia: dia(s.fin_vigencia),
      devolucion,
    },
    eventos,
    documentos: documentos.map((x) => ({ ...x, fecha_contrato: dia(x.fecha_contrato) })),
    pagos,
  };
}

export async function documento(organizacionId, id) {
  exigirUuid(id);
  const { rows: [d] } = await pool.query(
    `SELECT d.tipo, d.version, d.contenido, s.codigo FROM ov_documento d JOIN ov_solicitud s ON s.id = d.solicitud_id
      WHERE d.id = $1 AND s.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, organizacionId]);
  if (!d) throw new ErrorOv('No existe ese documento.', 404);
  return d;
}

// ---------------------------------------------------------------------------
// Firma (modo guiado de MiGrup) y entrega
// ---------------------------------------------------------------------------
export async function migrupEnviado(organizacionId, id, usuario) {
  exigirUuid(id);
  return enTransaccion(async (c) => {
    const s = await bloquearPorId(c, id, organizacionId);
    if (!s) throw new ErrorOv('No existe esa solicitud.', 404);
    if (s.estado === 'en_firma') return s;
    // 04-11-2026: si el robot lo está enviando, marcarlo a mano y subirlo a mano
    // terminaría en dos documentos firmados con el certificado de Matías.
    if (s.migrup_estado === 'enviando') throw new ErrorOv('El robot está enviando este contrato a MiGrup. Espera un momento y revisa.', 409);
    return transicionar(c, s, 'en_firma', { ...quien(usuario), detalle: 'Contrato enviado a firma en MiGrup', campos: { migrup_estado: 'enviado', migrup_enviado_at: new Date() } });
  });
}

// El PDF llega como cuerpo binario (application/pdf), no en base64 dentro de un
// JSON: el servidor parsea los JSON con tope de 10 MB y un PDF de 10 MB en
// base64 pesa 13,4 MB (ver src/routes/ov.routes.js).
const leerPdf = (pdf) => {
  if (!pdf || !Buffer.isBuffer(pdf) || !pdf.length) throw new ErrorOv('Falta el PDF.');
  if (pdf.length > MAX_PDF_BYTES) throw new ErrorOv('El PDF pesa más de 10 MB.');
  if (!esPdf(pdf)) throw new ErrorOv('El archivo no es un PDF.');
  return pdf;
};

/** El PDF firmado por las dos partes. Lo guarda inmutable y manda el correo final. */
export async function subirFirmado(organizacionId, id, { pdf: archivo }, usuario, deps = {}) {
  exigirUuid(id);
  const pdf = leerPdf(archivo);
  const hash = sha256(pdf);
  await enTransaccion(async (c) => {
    let s = await bloquearPorId(c, id, organizacionId);
    if (!s) throw new ErrorOv('No existe esa solicitud.', 404);
    if (!['aceptada', 'en_firma'].includes(s.estado)) {
      throw new ErrorOv(`Solo se sube el firmado de un contrato aceptado o en firma (está en «${ETIQUETA_ESTADO[s.estado]}»).`, 409);
    }
    // Si nadie marcó «enviado a MiGrup», se deja constancia del paso igual.
    if (s.estado === 'aceptada') s = await transicionar(c, s, 'en_firma', { ...quien(usuario), detalle: 'Enviado a MiGrup (marcado al subir el firmado)', campos: { migrup_estado: 'enviado', migrup_enviado_at: new Date() } });
    const { rows: [v] } = await c.query(`SELECT COALESCE(MAX(version), 0) + 1 AS v FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'firmado'`, [s.id]);
    await c.query(
      `INSERT INTO ov_documento (solicitud_id, tipo, version, contrato_version, fecha_contrato, sha256, contenido, tamano, vigente, creado_por)
       VALUES ($1, 'firmado', $2, $3, $4::date, $5, $6, $7, true, $8)`,
      [s.id, Number(v.v), s.contrato_version, dia(s.fecha_contrato), hash, pdf, pdf.length, usuario?.nombre || 'Equipo']);
    await transicionar(c, s, 'firmada', { ...quien(usuario), detalle: `PDF firmado subido (sha256 ${hash.slice(0, 12)}…)`, campos: { migrup_estado: 'firmado', firmado_at: new Date() } });
  });
  // Contrato del equipo firmado ANTES de pagar (14-11-2026): el alta y el
  // correo final esperan el pago (cláusula 3ª: firma y pago íntegro). Cuando
  // llegue, efectosDePagoEquipo los hace solos.
  const { rows: [hecho] } = await pool.query(`SELECT * FROM ov_solicitud WHERE id = $1`, [id]);
  if (esDelEquipo(hecho) && !hecho.pagado_at) {
    await enTransaccion((c) => anotar(c, hecho, 'Firmado. El correo final y el alta en el CRM salen cuando llegue el pago.', quien(usuario)));
    return hecho;
  }
  // Con el contrato firmado ya es cliente: queda en el CRM solo, sin esperar
  // al correo final («hay que guardarlo como cliente, se debe crear en
  // automático», Felipe, 21-10-2026). Si algo no calza, se avisa y el botón
  // «Dar de alta» queda para hacerlo a mano.
  await altaAutomatica(organizacionId, id, usuario);
  return enviarCorreoFinal(organizacionId, id, usuario, deps);
}

/** El alta en el CRM sin que nadie la pida. Nunca lanza. */
export async function altaAutomatica(organizacionId, id, usuario) {
  try {
    const { rows: [s] } = await pool.query(
      `SELECT codigo, alta_at FROM ov_solicitud WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, organizacionId]);
    // Una prueba también se da de alta (23-10-2026), marcada es_prueba: ver darDeAlta.
    if (!s || s.alta_at) return null;
    const r = await darDeAlta(organizacionId, id, usuario || { nombre: 'Sistema' });
    if (r.avisos?.length) {
      await avisarEquipo(organizacionId, { titulo: `Oficina virtual ${s.codigo}: cliente dado de alta, revisar`, descripcion: r.avisos.join(' '), solicitudId: id });
    }
    return r;
  } catch (e) {
    console.warn(`⚠️ [OV] Alta automática en el CRM (${id}):`, e.message);
    await avisarEquipo(organizacionId, {
      titulo: 'Oficina virtual: no se pudo dar de alta en el CRM', descripcion: `${e.message} Hazlo con el botón «Dar de alta en el CRM» de la solicitud.`,
      solicitudId: id, prioridad: 'alta',
    });
    return null;
  }
}

/**
 * El correo final: SOLO desde «firmada» (o para reenviarlo desde «entregada» o
 * «error»), con el último PDF firmado y los anexos activos (RF-11). Reenviar no
 * crea otro contrato.
 */
export async function enviarCorreoFinal(organizacionId, id, usuario, deps = {}) {
  exigirUuid(id);
  const { rows: [s] } = await pool.query(
    `SELECT * FROM ov_solicitud WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, organizacionId]);
  if (!s) throw new ErrorOv('No existe esa solicitud.', 404);
  if (!['firmada', 'entregada', 'error'].includes(s.estado)) {
    throw new ErrorOv('El correo final sale solo con el contrato firmado por las dos partes.', 409);
  }
  const { rows: [firmado] } = await pool.query(
    `SELECT contenido FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'firmado' ORDER BY version DESC LIMIT 1`, [id]);
  if (!firmado) throw new ErrorOv('No hay un PDF firmado.', 409);
  const { rows: anexos } = await pool.query(
    `SELECT nombre, contenido FROM ov_anexo WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND activo ORDER BY orden, created_at`, [organizacionId]);
  let ok = true; let resultado;
  try {
    await (deps.correoFinal || correos.correoFinal)(s, { firmado, anexos });
    resultado = `Enviado a ${correos.destinatarios(s)} con ${anexos.length} anexo(s)`;
  } catch (e) {
    ok = false; resultado = `No salió: ${String(e.message).slice(0, 300)}`;
  }
  return enTransaccion(async (c) => {
    const x = await bloquearPorId(c, id, organizacionId);
    const campos = { correo_resultado: resultado, ...(ok ? { correo_entregado_at: new Date() } : {}) };
    const reenvio = x.estado !== 'firmada';
    const detalleEvento = `${reenvio ? 'Reenvío del correo final' : 'Correo final'}: ${resultado}`;
    // Un reenvío que falla no le quita la entrega a quien ya recibió el correo:
    // queda anotado y la solicitud sigue «entregada».
    if (!ok && x.estado === 'entregada') {
      const y = await actualizar(c, x.id, { correo_resultado: resultado });
      await anotar(c, y, detalleEvento, quien(usuario));
      return y;
    }
    return transicionar(c, x, ok ? 'entregada' : 'error', { ...quien(usuario), detalle: detalleEvento, campos });
  });
}

export async function rechazar(organizacionId, id, motivo, usuario) {
  exigirUuid(id);
  const m = String(motivo || '').trim().slice(0, 500);
  if (m.length < 5) throw new ErrorOv('Escribe el motivo del rechazo.');
  return enTransaccion(async (c) => {
    const s = await bloquearPorId(c, id, organizacionId);
    if (!s) throw new ErrorOv('No existe esa solicitud.', 404);
    const pagada = Boolean(s.pagado_at);
    const x = await transicionar(c, s, 'rechazada', { ...quien(usuario), detalle: `Rechazada: ${m}`, campos: { rechazo_motivo: m } });
    if (pagada) {
      const { crearTarea } = await import('./avisos.js');
      await crearTarea(c, {
        organizacionId, prioridad: 'alta',
        titulo: `Devolver ${pesos(s.monto)} · oficina virtual ${s.codigo} (rechazada)`,
        descripcion: `Simple Pyme rechazó una solicitud ya pagada (${m}). Devolver el pago por Flow o transferencia y marcar «Devolución hecha».${s.doc_estado === 'emitido' ? `\nTiene factura N° ${s.doc_folio}: emitir la nota de crédito.` : ''}`,
      });
    }
    return x;
  });
}

export async function devolucionHecha(organizacionId, id, usuario) {
  exigirUuid(id);
  return enTransaccion(async (c) => {
    const s = await bloquearPorId(c, id, organizacionId);
    if (!s) throw new ErrorOv('No existe esa solicitud.', 404);
    if (s.estado === 'rechazada' && !s.pagado_at) throw new ErrorOv('Esa solicitud no tenía un pago que devolver.', 409);
    return transicionar(c, s, 'devuelta', { ...quien(usuario), detalle: 'Devolución hecha', campos: { devolucion_hecha_at: new Date() } });
  });
}

// ---------------------------------------------------------------------------
// Alta en el CRM (RF-16)
// ---------------------------------------------------------------------------
// CUIDADO CON EL COBRO DEL MES: una empresa con `precio_mensual` (honorario
// propio) se cobra TODOS los meses aunque su plan sea anual (planPeriodico.js).
// La venta online entra con el plan «OFICINA VIRTUAL ONLINE» y SIN honorario
// propio, y con un cobro del mes del contrato: así el Cobro del Mes no la
// vuelve a cobrar hasta 12 meses después (qa/casos/ov-crm.test.mjs).
/**
 * Deja el plan que se vendió entre los planes contratados de la empresa
 * (empresa_plan) y devuelve su id. Nunca le quita ni le cambia un plan.
 *   · Si la ficha tenía un plan sin registrar en empresa_plan (cliente antiguo),
 *     primero se registra ese, para no perderlo al agregar la oficina.
 *   · Si ya tenía ESTE plan vigente, se usa ese (dar de alta no lo duplica).
 *   · Si tenía OTRA oficina virtual vigente, queda el aviso: se cobrarían las dos.
 */
async function registrarPlanContratado(c, { emp, plan, planVenta, organizacionId, avisos, notas, renovacion = false }) {
  if (emp.plan_id && emp.plan_id !== plan.id) await reabrirPlanPrincipal(c, emp.id);
  const { rows: antes } = await c.query(
    `SELECT ep.id, ep.plan_id, p.nombre FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id
      WHERE ep.empresa_id = $1 AND ep.fecha_termino IS NULL`, [emp.id]);
  // Precio pactado (contratos del equipo): queda en el plan contratado, que es
  // lo que lee el Cobro del Mes para la próxima renovación.
  const pactado = planVenta.pactado ? planVenta.neto : null;
  const ya = antes.find((r) => r.plan_id === plan.id);
  if (ya) {
    if (pactado) await c.query(`UPDATE empresa_plan SET precio_pactado = $2, updated_at = now() WHERE id = $1`, [ya.id, pactado]);
    return ya.id;
  }
  if (!antes.length && emp.precio_mensual !== null && emp.precio_mensual !== undefined) {
    avisos.push(`La empresa tenía un honorario propio de ${pesos(emp.precio_mensual)} sin plan registrado: ahora su único plan es «${planVenta.plan}». Revisa su ficha.`);
  }
  const r = await agregarPlan(c, { empresaId: emp.id, planId: plan.id, precioPactado: pactado, organizacionId });
  if (r.error) throw new ErrorOv(`No se pudo agregar el plan «${planVenta.plan}»: ${r.error}`, 409);
  const otrasOv = antes.filter((x) => /oficina\s*virtual/i.test(x.nombre));
  if (otrasOv.length && renovacion) {
    // RENOVACIÓN (14-11-2026): el contrato nuevo reemplaza al anterior. La
    // oficina vieja se da de baja para que no se cobren las dos.
    for (const x of otrasOv) await darDeBajaPlan(c, { empresaPlanId: x.id, organizacionId });
    notas.push(`renovación: se dio de baja ${otrasOv.map((x) => `«${x.nombre}»`).join(' y ')}`);
  } else if (otrasOv.length) {
    avisos.push(`Ya tenía ${otrasOv.map((x) => `«${x.nombre}»`).join(' y ')} vigente: si esta compra lo reemplaza, dalo de baja en su ficha (si no, se cobrarán los dos).`);
  }
  // Que siga con sus otros planes es lo esperado: va al historial, no es un aviso.
  const resto = antes.filter((x) => !/oficina\s*virtual/i.test(x.nombre)).map((x) => `«${x.nombre}»`);
  if (resto.length) notas.push(`se sumó a sus planes (sigue con ${resto.join(', ')})`);
  return r.id;
}

export async function darDeAlta(organizacionId, id, usuario, { cliente = null } = {}) {
  exigirUuid(id);
  const trabajo = async (c) => {
    let s = await bloquearPorId(c, id, organizacionId);
    if (!s) throw new ErrorOv('No existe esa solicitud.', 404);
    if (!['entregada', 'firmada', 'error'].includes(s.estado)) throw new ErrorOv('Se da de alta un cliente con el contrato firmado.', 409);
    if (s.alta_at) throw new ErrorOv('Ya está dado de alta en el CRM.', 409);
    // MODO PRUEBA (23-10-2026): una prueba SÍ se da de alta, para probar el
    // flujo entero, pero todo lo que crea queda marcado `es_prueba`:
    //   · nunca toca una empresa o persona real, aunque el RUT coincida (la
    //     huella del RUT de una prueba es otra: no choca con el índice único
    //     ni la encuentra quien busca por RUT);
    //   · el nombre lleva «[PRUEBA]» y no entra al Cobro del Mes ni a Bancos;
    //   · «Borrar datos de prueba» lo elimina todo.
    const prueba = esPrueba(s);
    const huella = (rut) => generateHash(prueba ? `PRUEBA:${cleanRutSeguro(rut)}` : rut);
    const d = datosDe(s);
    if (!d?.rutEmpresa || !d?.repRut) throw new ErrorOv('No se pueden leer los RUT del expediente (revisa ENCRYPTION_KEY).', 503);
    const avisos = [];
    // 12, 36 o 60 meses (12-11-2026): cada plazo es su plan del catálogo, con
    // su periodicidad, para que el Cobro del Mes no lo cobre antes de tiempo.
    const planVenta = planDeSolicitud(s);
    const { rows: [plan] } = await c.query(
      `SELECT id FROM plan WHERE nombre = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid LIMIT 1`, [planVenta.plan, organizacionId]);
    if (!plan) throw new ErrorOv(`No existe el plan «${planVenta.plan}» en el catálogo (¿se aplicó la migración?).`, 409);

    // 1. La empresa: la que ligó la factura, o la del mismo RUT, o una nueva.
    const rutHash = huella(d.rutEmpresa);
    let { rows: [emp] } = await c.query(
      `SELECT id, plan_id, precio_mensual FROM empresa
        WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND (id = $2::uuid OR rut_hash = $3)
          AND es_prueba = $4
        ORDER BY (id = $2::uuid) DESC LIMIT 1`, [organizacionId, s.empresa_id, rutHash, prueba]);
    if (!emp) {
      ({ rows: [emp] } = await c.query(
        `INSERT INTO empresa (razon_social, rut_encrypted, rut_hash, giro, tipo_cliente, email_corporativo, telefono_corporativo,
                              nombre_rep, rut_rep_encrypted, rut_rep_hash, organizacion_id, plan_id, activo, en_cartera, es_nuevo, es_prueba)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::uuid, $12::uuid, true, true, true, $13)
         RETURNING id, plan_id, precio_mensual`,
        [prueba ? `[PRUEBA] ${d.razonSocial}` : d.razonSocial, encrypt(d.rutEmpresa), rutHash, d.giro, d.tipoCliente === 'persona' ? 'Persona' : 'Empresa',
         d.repCorreo, d.repTelefono, d.repNombre, encrypt(d.repRut), huella(d.repRut), organizacionId, plan.id, prueba]));
    } else {
      await c.query(
        `UPDATE empresa SET nombre_rep = COALESCE(NULLIF(nombre_rep, ''), $2), rut_rep_encrypted = COALESCE(rut_rep_encrypted, $3),
                rut_rep_hash = COALESCE(rut_rep_hash, $4), email_corporativo = COALESCE(NULLIF(email_corporativo, ''), $5),
                giro = CASE WHEN giro IS NULL OR giro = 'Por definir' THEN $6 ELSE giro END
          WHERE id = $1`, [emp.id, d.repNombre, encrypt(d.repRut), generateHash(d.repRut), d.repCorreo, d.giro]);
    }

    // 1b. LO QUE CONTRATÓ VA A SUS PLANES (13-11-2026). Desde el 28-10 el Cobro
    //     del Mes cobra lo que está en empresa_plan, no empresa.plan_id. Antes el
    //     alta solo tocaba la ficha: una empresa nueva quedaba sin planes (la
    //     renovación nunca se cobraba) y a una que ya existía no se le agregaba
    //     la oficina virtual. «Si no existe la empresa se debe crear y si existe
    //     se le debe añadir lo que contrató con la periodicidad determinada»
    //     (Felipe). Se SUMA a lo que ya tenía; no le cambia sus otros planes.
    const notas = [];
    const empresaPlanId = await registrarPlanContratado(c, { emp, plan, planVenta, organizacionId, avisos, notas, renovacion: s.motivo === 'renovacion' });

    // 2. La persona del representante (o la persona natural).
    const repHash = huella(d.repRut);
    let { rows: [per] } = await c.query(
      `SELECT id FROM persona WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND rut_hash = $2 AND es_prueba = $3 LIMIT 1`,
      [organizacionId, repHash, prueba]);
    if (!per) {
      const n = partirNombre(d.repNombre);
      ({ rows: [per] } = await c.query(
        `INSERT INTO persona (nombre, segundo_nombre, apellidos, rut_encrypted, rut_hash, estado, origen, direccion, comuna, region,
                              organizacion_id, creado_por, rubro, es_prueba)
         VALUES ($1, $2, $3, $4, $5, 'activo', 'web', $6, $7, $8, $9::uuid, $10::uuid, $11, $12) RETURNING id`,
        [prueba ? `[PRUEBA] ${n.nombre || d.repNombre}` : (n.nombre || d.repNombre), n.segundoNombre || null, n.apellidos || null,
         encrypt(d.repRut), repHash, d.repDireccion, d.repComuna, d.repRegion, organizacionId, usuario?.usuarioId || null, 'Oficina virtual', prueba]));
      // $2::text en las dos: el mismo parámetro como columna y dentro de lower()
      // da «inconsistent types deduced» (como en crm.controllers.js).
      await c.query(`INSERT INTO persona_correo (persona_id, correo, correo_norm, tipo, principal) VALUES ($1, $2::text, lower($2::text), 'personal', true)`, [per.id, d.repCorreo]);
      await c.query(`INSERT INTO persona_telefono (persona_id, telefono, telefono_norm, tipo, principal) VALUES ($1, $2, $3, 'movil', true)`, [per.id, d.repTelefono, String(d.repTelefono).replace(/\D/g, '').slice(-9)]);
    } else {
      await c.query(`UPDATE persona SET estado = 'activo' WHERE id = $1 AND estado = 'prospecto'`, [per.id]);
    }
    await c.query(
      `INSERT INTO persona_empresa (persona_id, empresa_id, cargo, principal)
       SELECT $1::uuid, $2::uuid, $3::text, true
        WHERE NOT EXISTS (SELECT 1 FROM persona_empresa WHERE persona_id = $1::uuid AND empresa_id = $2::uuid)`,
      [per.id, emp.id, d.tipoCliente === 'persona' ? 'Titular' : 'Representante legal']);

    // 3. El cobro del período: el de la factura si la hubo; si no, uno PAGADO
    //    sin folio (boleta pendiente o persona sin inicio de actividades).
    const periodo = `${dia(s.fecha_contrato).slice(0, 7)}-01`;
    let cobroId = null;
    if (s.doc_folio) {
      const { rows: [cb] } = await c.query(
        `SELECT id FROM cobro_mensual WHERE TRIM(folio) = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid LIMIT 1`, [s.doc_folio, organizacionId]);
      cobroId = cb?.id || null;
      if (cobroId) await c.query('UPDATE cobro_mensual SET empresa_id = $2 WHERE id = $1 AND empresa_id <> $2', [cobroId, emp.id]);
    }
    if (!cobroId) {
      const nota = `${s.motivo === 'renovacion' ? 'Renovación oficina virtual' : 'Oficina virtual online'}${planVenta.meses === 12 ? '' : ` ${planVenta.plazo}`} · ${s.codigo} · pagada por Flow${s.doc_tipo === 'boleta' ? ' (boleta pendiente)' : s.doc_tipo === 'ninguno' ? ' (sin documento tributario: persona sin inicio de actividades)' : ''}`;
      // Si el Cobro del Mes ya le había creado un cobro POR_EMITIR de ese mes, se
      // usa ese, pero solo uno suelto o de este mismo plan: el de otro plan (la
      // contabilidad GO del mes, p. ej.) es otro cobro y no se toca.
      const { rows: [porEmitir] } = await c.query(
        `SELECT id FROM cobro_mensual WHERE empresa_id = $1 AND periodo = $2::date AND (folio IS NULL OR TRIM(folio) = '') AND estado = 'POR_EMITIR'
            AND (empresa_plan_id IS NULL OR empresa_plan_id = $3) LIMIT 1`,
        [emp.id, periodo, empresaPlanId]);
      if (porEmitir) {
        await c.query(
          `UPDATE cobro_mensual SET estado = 'PAGADA', monto_esperado = $2, fecha_pago = $3, medio_pago = 'flow',
                  servicio_desde = $4::date, servicio_hasta = $5::date, nota_precio = $6 WHERE id = $1`,
          [porEmitir.id, planVenta.neto, s.pagado_at || new Date(), dia(s.inicio_vigencia), dia(s.fin_vigencia), nota]);
        cobroId = porEmitir.id;
      } else {
        // En una prueba el cobro lleva el folio simulado («P-NNNN») y la marca.
        const { rows: [nuevo] } = await c.query(
          `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado, fecha_pago, medio_pago,
                                      servicio_desde, servicio_hasta, nota_precio, es_prueba, folio, monto_facturado)
           VALUES ($1::uuid, $2, $3::date, $4, 'PAGADA', $5, 'flow', $6::date, $7::date, $8, $9, $10, $11) RETURNING id`,
          [organizacionId, emp.id, periodo, planVenta.neto, s.pagado_at || new Date(), dia(s.inicio_vigencia), dia(s.fin_vigencia),
           prueba ? `[PRUEBA] ${nota}` : nota, prueba, prueba ? (s.doc_folio || null) : null, prueba && s.doc_folio ? planVenta.neto : null]);
        cobroId = nuevo.id;
      }
    }
    // El cobro pagado queda como el de ESTE plan: así el Cobro del Mes sabe que
    // ya se cobró y no lo vuelve a cobrar hasta que se cumpla el período.
    if (cobroId && empresaPlanId) {
      await c.query(`UPDATE cobro_mensual SET empresa_plan_id = $2 WHERE id = $1 AND empresa_plan_id IS NULL`, [cobroId, empresaPlanId]);
    }
    if (s.pago_flow_id && cobroId && !prueba) {
      await c.query(`UPDATE pago_flow SET cobro_id = COALESCE(cobro_id, $2), empresa_id = COALESCE(empresa_id, $3) WHERE id = $1`, [s.pago_flow_id, cobroId, emp.id]);
    }

    s = await actualizar(c, s.id, { empresa_id: emp.id, persona_id: per.id, alta_at: new Date() });
    await anotar(c, s, `Dado de alta en el CRM con el plan «${planVenta.plan}»${notas.length ? `; ${notas.join('; ')}` : ''}${avisos.length ? `. Avisos: ${avisos.join(' ')}` : ''}`, quien(usuario));
    return { solicitud: s, empresaId: emp.id, personaId: per.id, cobroId, avisos };
  };
  return cliente ? trabajo(cliente) : enTransaccion(trabajo);
}

// ---------------------------------------------------------------------------
// Textos editables (RF-03)
// ---------------------------------------------------------------------------
export async function leerContenido(organizacionId, cliente = pool) {
  const { rows } = await cliente.query(
    `SELECT clave, valor FROM ov_contenido WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid`, [organizacionId]);
  return mezclarContenido(Object.fromEntries(rows.map((r) => [r.clave, r.valor])));
}

export async function guardarContenido(organizacionId, cambios, usuario) {
  if (!organizacionId) throw new ErrorOv('Sin organización.', 400);
  if (!cambios || typeof cambios !== 'object') throw new ErrorOv('Nada que guardar.');
  const limpios = {};
  for (const [k, v] of Object.entries(cambios)) {
    try { limpios[k] = validarValorContenido(k, v); } catch (e) { throw new ErrorOv(e.message); }
  }
  await enTransaccion(async (c) => {
    for (const [k, v] of Object.entries(limpios)) {
      await c.query(
        `INSERT INTO ov_contenido (organizacion_id, clave, valor, actualizado_por, updated_at) VALUES ($1::uuid, $2, $3::jsonb, $4, now())
         ON CONFLICT (organizacion_id, clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_por = EXCLUDED.actualizado_por, updated_at = now()`,
        [organizacionId, k, JSON.stringify(v), usuario?.nombre || null]);
    }
  });
  return leerContenido(organizacionId);
}

/** Vuelve una clave a su texto por defecto. */
export async function restablecerContenido(organizacionId, clave) {
  await pool.query(`DELETE FROM ov_contenido WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND clave = $2`, [organizacionId, String(clave)]);
  return leerContenido(organizacionId);
}

// ---------------------------------------------------------------------------
// Anexos del correo final
// ---------------------------------------------------------------------------
export async function listarAnexos(organizacionId) {
  const { rows } = await pool.query(
    `SELECT id, nombre, tamano, sha256, activo, orden, subido_por, created_at FROM ov_anexo
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid ORDER BY orden, created_at`, [organizacionId]);
  return rows;
}

export async function subirAnexo(organizacionId, { nombre, pdf: archivo }, usuario) {
  const n = String(nombre || '').trim().replace(/[\\/:*?"<>|]+/g, '-').slice(0, 180);
  if (!n) throw new ErrorOv('Ponle un nombre al anexo.');
  const pdf = leerPdf(archivo);
  const { rows: [o] } = await pool.query(
    `SELECT COALESCE(MAX(orden), 0) + 1 AS o FROM ov_anexo WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid`, [organizacionId]);
  const { rows: [a] } = await pool.query(
    `INSERT INTO ov_anexo (organizacion_id, nombre, contenido, tamano, sha256, activo, orden, subido_por)
     VALUES ($1::uuid, $2, $3, $4, $5, true, $6, $7)
     RETURNING id, nombre, tamano, sha256, activo, orden, subido_por, created_at`,
    [organizacionId, n, pdf, pdf.length, sha256(pdf), Number(o.o), usuario?.nombre || null]);
  return a;
}

export async function editarAnexo(organizacionId, id, { activo, orden, nombre } = {}) {
  exigirUuid(id);
  const { rows: [a] } = await pool.query(
    `UPDATE ov_anexo SET activo = COALESCE($3, activo), orden = COALESCE($4, orden), nombre = COALESCE(NULLIF($5, ''), nombre)
      WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid
      RETURNING id, nombre, tamano, sha256, activo, orden, subido_por, created_at`,
    [id, organizacionId, typeof activo === 'boolean' ? activo : null, Number.isInteger(orden) ? orden : null,
     nombre ? String(nombre).trim().slice(0, 180) : null]);
  if (!a) throw new ErrorOv('No existe ese anexo.', 404);
  return a;
}

export async function borrarAnexo(organizacionId, id) {
  exigirUuid(id);
  const { rowCount } = await pool.query(`DELETE FROM ov_anexo WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, organizacionId]);
  if (!rowCount) throw new ErrorOv('No existe ese anexo.', 404);
  return { ok: true };
}

export async function anexoPdf(organizacionId, id) {
  exigirUuid(id);
  const { rows: [a] } = await pool.query(`SELECT nombre, contenido FROM ov_anexo WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, organizacionId]);
  if (!a) throw new ErrorOv('No existe ese anexo.', 404);
  return a;
}

// ---------------------------------------------------------------------------
// Conversaciones del chatbot
// ---------------------------------------------------------------------------
export async function listarChats(organizacionId, { sinRespuesta = false } = {}) {
  const { rows } = await pool.query(
    `SELECT ch.id, ch.sin_respuesta, ch.contacto, ch.alerta_enviada_at, ch.alerta_resultado, ch.mensajes, ch.created_at, ch.updated_at,
            s.codigo AS solicitud_codigo,
            (SELECT texto FROM ov_chat_mensaje m WHERE m.chat_id = ch.id AND m.rol = 'cliente' ORDER BY created_at LIMIT 1) AS primera
       FROM ov_chat ch LEFT JOIN ov_solicitud s ON s.id = ch.solicitud_id
      WHERE ch.organizacion_id IS NOT DISTINCT FROM $1::uuid AND ($2::boolean IS FALSE OR ch.sin_respuesta)
      ORDER BY ch.updated_at DESC LIMIT 300`, [organizacionId, Boolean(sinRespuesta)]);
  return rows;
}

export async function mensajesDeChat(organizacionId, id) {
  exigirUuid(id);
  const { rows: [ch] } = await pool.query(`SELECT id FROM ov_chat WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, organizacionId]);
  if (!ch) throw new ErrorOv('No existe esa conversación.', 404);
  const { rows } = await pool.query(`SELECT rol, texto, intencion, sin_respuesta, created_at FROM ov_chat_mensaje WHERE chat_id = $1 ORDER BY created_at, (rol = 'bot'), id`, [id]);
  return rows;
}

// ---------------------------------------------------------------------------
// Embudo (RF-14): visitas → iniciadas → pagadas → aceptadas → firmadas → entregadas
// ---------------------------------------------------------------------------
export async function embudo(organizacionId, { desde = null, hasta = null } = {}) {
  const v = [organizacionId];
  let rango = '';
  if (desde && /^\d{4}-\d{2}-\d{2}$/.test(desde)) { v.push(desde); rango += ` AND created_at >= ($${v.length}::date::timestamp AT TIME ZONE 'America/Santiago')`; }
  if (hasta && /^\d{4}-\d{2}-\d{2}$/.test(hasta)) { v.push(hasta); rango += ` AND created_at < (($${v.length}::date + 1)::timestamp AT TIME ZONE 'America/Santiago')`; }
  // Sin pruebas (16-11-2026): una PRUEBA-… «pagada» en modo prueba salía en el
  // embudo como un pago real, y las visitas desde localhost como campaña.
  const desdeLocal = `COALESCE(utm->>'landing_url', '') ~* '^https?://(localhost|127\\.0\\.0\\.1)'`;
  const [{ rows: visitas }, { rows: sols }] = await Promise.all([
    pool.query(`SELECT utm, to_char(date_trunc('week', created_at AT TIME ZONE 'America/Santiago'), 'YYYY-MM-DD') AS semana
                  FROM ov_visita WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND NOT (${desdeLocal})${rango}`, v),
    pool.query(`SELECT utm, estado, pagado_at, aceptado_at, firmado_at, correo_entregado_at,
                       to_char(date_trunc('week', created_at AT TIME ZONE 'America/Santiago'), 'YYYY-MM-DD') AS semana
                  FROM ov_solicitud WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND origen = 'web'
                   AND codigo NOT LIKE 'PRUEBA-%' AND NOT (${desdeLocal})${rango}`, v),
  ]);
  return armarEmbudo(visitas, sols);
}

export const ETAPAS_EMBUDO = ['visitas', 'iniciadas', 'pagadas', 'aceptadas', 'firmadas', 'entregadas'];

/** Puro: lo prueba qa/casos/ov-base.test.mjs. */
export function armarEmbudo(visitas = [], solicitudes = []) {
  const vacio = () => Object.fromEntries(ETAPAS_EMBUDO.map((e) => [e, 0]));
  const total = vacio(); const porCanal = {}; const porSemana = {};
  const sumar = (canal, semana, etapa) => {
    total[etapa]++;
    (porCanal[canal] ||= vacio())[etapa]++;
    (porSemana[semana] ||= vacio())[etapa]++;
  };
  for (const x of visitas) sumar(canalDeUtm(x.utm || {}), x.semana, 'visitas');
  for (const s of solicitudes) {
    const canal = canalDeUtm(s.utm || {});
    sumar(canal, s.semana, 'iniciadas');
    if (s.pagado_at) sumar(canal, s.semana, 'pagadas');
    if (s.aceptado_at) sumar(canal, s.semana, 'aceptadas');
    if (s.firmado_at) sumar(canal, s.semana, 'firmadas');
    if (s.estado === 'entregada' || s.correo_entregado_at) sumar(canal, s.semana, 'entregadas');
  }
  const conversion = (o) => (o.visitas ? Math.round((o.pagadas / o.visitas) * 1000) / 10 : null);
  return {
    total: { ...total, conversion: conversion(total) },
    porCanal: Object.entries(porCanal).map(([canal, o]) => ({ canal, ...o, conversion: conversion(o) })).sort((a, b) => b.iniciadas - a.iniciadas || b.visitas - a.visitas),
    porSemana: Object.entries(porSemana).map(([semana, o]) => ({ semana, ...o })).sort((a, b) => b.semana.localeCompare(a.semana)),
  };
}

/** Reenviar al cliente el enlace de su solicitud (por si perdió el correo). */
export async function reenviarEnlace(organizacionId, id) {
  exigirUuid(id);
  const { rows: [s] } = await pool.query(`SELECT * FROM ov_solicitud WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, organizacionId]);
  if (!s) throw new ErrorOv('No existe esa solicitud.', 404);
  const t = tokenDe(s);
  if (!t) throw new ErrorOv('No se puede leer el acceso del cliente (revisa ENCRYPTION_KEY).', 503);
  await correos.correoEnlaceSolicitud(s, t);
  return { ok: true, enviadoA: s.correo, fecha: fechaCorta(new Date().toISOString().slice(0, 10)) };
}

// ---------------------------------------------------------------------------
// MODO PRUEBA · borrar lo que dejaron las pruebas (23-10-2026)
// ---------------------------------------------------------------------------
// Todo lo de una prueba queda marcado `es_prueba` (empresa, persona, cobro,
// tarea) o con código PRUEBA-… (solicitud). Las tablas hijas se borran en
// cascada (empresa_plan, persona_correo, cobro_abono, ov_evento…). Las tareas
// de pruebas anteriores al 23-10 no tienen la marca: se reconocen por el
// código PRUEBA-… en el título, que lo pone el propio sistema.
const SQL_TAREAS_PRUEBA = `organizacion_id IS NOT DISTINCT FROM $1::uuid
  AND (es_prueba OR (tipo = 'ticket' AND titulo ~ 'PRUEBA-[0-9]{4}-[0-9]+')
       OR id IN (SELECT tarea_id FROM ov_solicitud WHERE codigo LIKE 'PRUEBA-%' AND organizacion_id IS NOT DISTINCT FROM $1::uuid))`;

export async function datosDePrueba(organizacionId, cliente = pool) {
  const { rows: [r] } = await cliente.query(
    `SELECT (SELECT count(*) FROM ov_solicitud WHERE codigo LIKE 'PRUEBA-%' AND organizacion_id IS NOT DISTINCT FROM $1::uuid)::int AS solicitudes,
            (SELECT count(*) FROM empresa WHERE es_prueba AND organizacion_id IS NOT DISTINCT FROM $1::uuid)::int AS empresas,
            (SELECT count(*) FROM persona WHERE es_prueba AND organizacion_id IS NOT DISTINCT FROM $1::uuid)::int AS personas,
            (SELECT count(*) FROM cobro_mensual WHERE es_prueba AND organizacion_id IS NOT DISTINCT FROM $1::uuid)::int AS cobros,
            (SELECT count(*) FROM tarea WHERE ${SQL_TAREAS_PRUEBA})::int AS tareas`, [organizacionId]);
  return r;
}

export async function borrarDatosDePrueba(organizacionId, usuario, { confirmar = false } = {}) {
  if (!confirmar) throw new ErrorOv('Confirma que quieres borrar los datos de prueba.');
  return enTransaccion(async (c) => {
    const antes = await datosDePrueba(organizacionId, c);
    await c.query(`DELETE FROM tarea WHERE ${SQL_TAREAS_PRUEBA}`, [organizacionId]);
    await c.query(`DELETE FROM cobro_mensual WHERE es_prueba AND organizacion_id IS NOT DISTINCT FROM $1::uuid`, [organizacionId]);
    // Los contratos aceptados/firmados son inmutables (trigger); el de una
    // PRUEBA-… se deja borrar solo con esta marca, dentro de esta transacción.
    await c.query(`SELECT set_config('ov.borrar_pruebas', 'on', true)`);
    await c.query(
      `DELETE FROM ov_documento WHERE solicitud_id IN (
         SELECT id FROM ov_solicitud WHERE codigo LIKE 'PRUEBA-%' AND organizacion_id IS NOT DISTINCT FROM $1::uuid)`, [organizacionId]);
    await c.query(`SELECT set_config('ov.borrar_pruebas', 'off', true)`);
    await c.query(`DELETE FROM ov_solicitud WHERE codigo LIKE 'PRUEBA-%' AND organizacion_id IS NOT DISTINCT FROM $1::uuid`, [organizacionId]);
    await c.query(`DELETE FROM persona WHERE es_prueba AND organizacion_id IS NOT DISTINCT FROM $1::uuid`, [organizacionId]);
    await c.query(`DELETE FROM empresa WHERE es_prueba AND organizacion_id IS NOT DISTINCT FROM $1::uuid`, [organizacionId]);
    console.log(`🧹 [OV] ${usuario?.nombre || 'Alguien'} borró los datos de prueba:`, JSON.stringify(antes));
    return antes;
  });
}
