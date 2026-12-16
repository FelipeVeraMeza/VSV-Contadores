// OFICINA VIRTUAL · LA FACTURA DE LA VENTA · 20-10-2026
// ----------------------------------------------------------------------------
// «La emite el sistema solo, y solo si el cliente tiene RUT de empresa»
// (Matías, 20-10-2026, 18:44). Empresa o persona de 1ª categoría → factura
// afecta (33) por $45.000 neto con la cuenta del SII del sistema, usando el
// MISMO robot de la factura individual (factura_manual.mjs). 2ª categoría o
// sin inicio de actividades → tarea (ver solicitudes.js · aceptar).
//
// CUÁNDO: al ACEPTAR el contrato, no al primer guardado del formulario. En el
// paso 4 el cliente todavía puede corregir el RUT: una factura emitida antes
// quedaría mal y habría que anularla con una nota de crédito.
//
// LA REGLA QUE NO SE NEGOCIA: un expediente emite como máximo UNA factura.
//   · `doc_estado` pasa de «pendiente» a «emitiendo» con un UPDATE condicional:
//     dos procesos a la vez nunca toman el mismo expediente.
//   · si el robot falla, NO se reintenta solo: puede haber alcanzado a firmar
//     en el SII antes de caerse, y reintentar sacaría una segunda factura. Queda
//     una tarea para revisar el SII y emitirla a mano si no salió.
//   · lo único que se reintenta es «la cuenta del SII está ocupada», que pasa
//     ANTES de abrir el navegador.
//
// LO QUE HACE EL ROBOT POR SU CUENTA (y por qué después se corrige): con
// `empresa_id = 'EXTERNO'` busca la empresa por RUT y, si no está, la crea sin
// plan; y registra el cobro de la factura. Una empresa sin plan cuenta como
// MENSUAL para el Cobro del Mes (le generaría un cobro de $0 cada mes): por eso
// acá se le asigna enseguida el plan «OFICINA VIRTUAL ONLINE», sin honorario
// propio, y el pago de Flow queda ligado a ese cobro para que la bandeja de
// pagos lo proponga por orden (y una persona lo apruebe, regla del 06-10).
// ============================================================================
import { pool } from '../../database/db.js';
import { credencialesDelSistema, puedeUsarCuentaDelSistema } from '../../utils/credencialesFacturacion.js';
import { claveDeCuenta, cuentaOcupada, tomarCuenta, soltarCuenta } from '../../utils/candadoSii.js';
import { cleanRut } from '../../lib/rut.js';
import { mesPagoPorDefecto } from '../../lib/vencimiento.js';
import { planDeSolicitud, fechaCorta, pesos, rutParaMostrar } from '../../lib/ovSolicitud.js';
import { enTransaccion, actualizar, anotar, datosDe, dia, esPrueba, ErrorOv, esDelEquipo, pagoManualDe } from './solicitudes.js';
import { crearTarea, avisarEquipo } from './avisos.js';

export const MINUTOS_EMITIENDO = 20;
const ESTADOS_SIN_FACTURA = ['devolucion_solicitada', 'devuelta', 'rechazada'];

// UNA FACTURA POR OFICINA Y PERÍODO (11-12-2026). La regla de arriba cuida un
// expediente; esta cuida al CLIENTE: si otro expediente suyo ya tiene una
// factura vigente (emitida y no anulada) por una vigencia que se cruza, el
// robot no sale. Isidora Torres (OV-2026-2021 → 2648) y OCARANZA (1726 y 1727)
// recibieron o casi reciben dos facturas por la misma oficina. Una renovación
// parte el día después del vencimiento: no se cruza y factura normal.
export const POSIBLE_DUPLICADA = 'Posible factura duplicada';
export async function facturaDelMismoPeriodo(c, s) {
  const inicio = dia(s.inicio_vigencia); const fin = dia(s.fin_vigencia);
  if (!inicio || !fin || (!s.empresa_id && !s.rut_empresa_hash)) return null;
  const { rows: [o] } = await c.query(
    `SELECT codigo, doc_folio FROM ov_solicitud
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND id <> $2::uuid
        AND doc_estado = 'emitido' AND doc_folio IS NOT NULL AND codigo NOT LIKE 'PRUEBA-%'
        AND (($3::uuid IS NOT NULL AND empresa_id = $3::uuid) OR ($4::text IS NOT NULL AND rut_empresa_hash = $4::text))
        AND inicio_vigencia <= $6::date AND fin_vigencia >= $5::date
      ORDER BY doc_emitido_at DESC NULLS LAST LIMIT 1`,
    [s.organizacion_id, s.id, s.empresa_id || null, s.rut_empresa_hash || null, inicio, fin]);
  return o || null;
}

/**
 * Lo que recibe el robot: EXACTAMENTE lo que manda «Facturación → Emitir DTE →
 * Factura Única» (FacturaElectronicaModal.jsx · handleSubmitUnica), para que la
 * factura de la venta online sea una factura manual más, «con el RUT de la
 * empresa, como siempre se ha hecho» (Felipe, 22-10-2026):
 *   · la empresa del Búnker si ya está (por su RUT); si no, 'EXTERNO' y el
 *     robot la crea, igual que al facturar a mano a un RUT nuevo;
 *   · plan como concepto, $45.000 neto, mes del servicio = el del contrato y
 *     mes de pago = el sugerido (el siguiente);
 *   · y queda PAGADA (el «el cliente ya pagó» de esa pantalla): ver pagarConFlow.
 */
// Planes de 3 y 5 años (12-11-2026): el concepto, el monto y el detalle son los
// del plan de la solicitud. El anual sale igual que antes.
const detallePlan = (plan) => (plan.meses === 12 ? 'OFICINA VIRTUAL ANUAL' : `OFICINA VIRTUAL ${plan.plazo.toUpperCase()} (${plan.meses} MESES)`);

export function datosParaRobot(s, datos, organizacionId, empresaId = null) {
  const plan = planDeSolicitud(s);
  const [cuerpo, dv] = cleanRut(datos.rutEmpresa).split('-');
  const inicio = dia(s.inicio_vigencia); const fin = dia(s.fin_vigencia);
  const periodo = (dia(s.fecha_contrato) || '').slice(0, 7) || null;
  return {
    empresa_id: empresaId || 'EXTERNO',
    periodoServicio: periodo,
    mesPago: periodo ? mesPagoPorDefecto(periodo) : null,
    razonSocial: datos.razonSocial,
    rutReceptor: cuerpo,
    dvReceptor: dv,
    ciudadEmisor: 'Santiago',
    telefonoEmisor: '56978278733',
    ciudadReceptor: 'Santiago',
    contactoReceptor: datos.repCorreo,
    // El giro que el cliente declaró al contratar: el robot lo usa si el SII
    // no trae ninguno (11-12-2026, ver factura_manual.mjs).
    giroReceptor: datos.giro || '',
    producto: {
      nombre: plan.plan,
      cantidad: '1',
      unidad: '1',
      precio: String(plan.neto),
      descripcion: `${detallePlan(plan)} · VIGENCIA ${fechaCorta(inicio)} AL ${fechaCorta(fin)} · ${s.codigo}`,
    },
    tipo_documento: '33',
    organizacion_id: organizacionId,
    // Ya está pagada por Flow: el correo de la factura no la cobra (23-10-2026).
    pagada: true,
  };
}

const robotPorDefecto = async (datos, credenciales) => {
  const { emitirFacturaPuppeteer } = await import('../../components/facturacion/scripts/factura_manual.mjs');
  return emitirFacturaPuppeteer(datos, credenciales);
};

async function aTareaManual(id, motivo, { titulo, descripcion }) {
  await enTransaccion(async (c) => {
    const { rows: [s] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [id]);
    const x = await actualizar(c, id, { doc_estado: 'error', doc_error: String(motivo).slice(0, 500) });
    await anotar(c, x, `Factura no emitida: ${motivo}`);
    await crearTarea(c, { organizacionId: s.organizacion_id, prioridad: 'alta', titulo, descripcion });
  });
}

// Lo que el robot del SII lanza ANTES de entrar al SII (no abrió el navegador o
// el portal no cargó en 3 intentos): no se emitió nada, así que se puede volver
// a intentar sin riesgo de duplicar (16-12-2026). Hasta MAX_INTENTOS_FACTURA.
export const MAX_INTENTOS_FACTURA = 3;
export const SIN_ENTRAR_AL_SII = /demasiado lento o caído|Failed to launch the browser process|spawn\b[^\n]*EAGAIN|no tuvo recursos para abrir el navegador/i;

const datosFacturaTexto = (s, datos) => [
  `Razón social: ${datos.razonSocial}`,
  `RUT: ${rutParaMostrar(datos.rutEmpresa)}`,
  `Giro: ${datos.giro} (código ${datos.codigoActividad})`,
  `Correo: ${datos.repCorreo}`,
  `Monto: ${pesos(planDeSolicitud(s).neto)} neto + IVA = ${pesos(planDeSolicitud(s).total)} (ya pagado${s.pago_flow_id ? ' por Flow' : ' por transferencia'})`,
  `Detalle: Oficina virtual ${planDeSolicitud(s).meses === 12 ? 'anual' : `por ${planDeSolicitud(s).plazo}`}, vigencia ${fechaCorta(dia(s.inicio_vigencia))} al ${fechaCorta(dia(s.fin_vigencia))}, solicitud ${s.codigo}.`,
].join('\n');

/**
 * Emite la factura del expediente si le toca. Nunca lanza.
 * `deps` permite probarlo sin el SII (qa/casos/ov-servicios.test.mjs).
 */
export async function emitirDocumento(id, deps = {}) {
  const robot = deps.robot || robotPorDefecto;
  const credenciales = (deps.credenciales || credencialesDelSistema)();
  const puedeUsar = deps.puedeUsarCuenta || puedeUsarCuentaDelSistema;
  const candado = deps.candado || { claveDeCuenta, cuentaOcupada, tomarCuenta, soltarCuenta };
  try {
    const s = await enTransaccion(async (c) => {
      const { rows: [x] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [id]);
      if (!x || x.doc_tipo !== 'factura' || x.doc_estado !== 'pendiente') return null;
      // Una solicitud de prueba NUNCA llega al SII (modo prueba, 21-10-2026).
      // Desde el 23-10 se simula: folio «P-NNNN», PDF marcado «sin validez» y
      // el correo de la factura con [PRUEBA], para probar el flujo completo.
      if (esPrueba(x)) {
        const folio = folioDePrueba(x);
        const y = await actualizar(c, x.id, { doc_estado: 'emitido', doc_folio: folio, doc_emitido_at: new Date(), doc_error: null });
        await anotar(c, y, `Factura SIMULADA N° ${folio} (modo prueba: no se abrió el SII ni se emitió nada)`);
        return { simulada: y, folio };
      }
      if (ESTADOS_SIN_FACTURA.includes(x.estado)) {
        await actualizar(c, x.id, { doc_estado: 'tarea_manual', doc_error: 'La solicitud no siguió: no se emite factura.' });
        return null;
      }
      const otra = await facturaDelMismoPeriodo(c, x);
      if (otra) {
        const motivo = `${otra.codigo} ya tiene la factura N° ${otra.doc_folio} para este cliente, con una vigencia que se cruza con esta`;
        const y = await actualizar(c, x.id, { doc_estado: 'tarea_manual', doc_error: `${POSIBLE_DUPLICADA}: ${motivo}.` });
        await anotar(c, y, `Factura no emitida: ${motivo}. Una oficina se factura una vez por período.`);
        await crearTarea(c, {
          organizacionId: x.organizacion_id, prioridad: 'alta',
          titulo: `Oficina virtual ${x.codigo}: posible factura duplicada (no se emitió)`,
          descripcion: `${motivo}.\n\nSi ${x.codigo} reemplaza a ${otra.codigo}, la factura es la N° ${otra.doc_folio}: no emitas otra. Lo correcto era «Corregir contrato» sobre ${otra.codigo}.\nSi de verdad corresponde una segunda factura (otro servicio u otro período), anula primero la que sobra o emítela a mano y anota el folio.`,
        });
        return { duplicada: y, motivo };
      }
      return x;
    });
    if (!s) return { omitida: true };
    if (s.duplicada) {
      await avisarEquipo(s.duplicada.organizacion_id, { titulo: `Oficina virtual ${s.duplicada.codigo}: no se emitió una factura duplicada`, descripcion: s.motivo, solicitudId: s.duplicada.id, prioridad: 'alta' });
      return { ok: false, motivo: s.motivo, duplicada: true };
    }
    if (s.simulada) return simularFactura(s.simulada, s.folio, deps);
    const datos = datosDe(s);

    // SIN PAGO CONFIRMADO DE FLOW, NO HAY FACTURA (22-10-2026). La OV-2026-0092
    // quedó «pagada» por el modo prueba sin serlo y el robot salió a emitir una
    // factura REAL por datos de prueba; se salvó porque el SII cortó la conexión.
    // La factura de una venta online solo sale contra un pago real.
    // La única excepción (17-11-2026): un contrato del equipo que un
    // administrador marcó pagado por transferencia, con su constancia en el
    // historial (solicitudes.js · PAGO_MANUAL). Un `pagado_at` suelto no basta.
    const { rows: [pagoFlow] } = await pool.query(
      `SELECT estado FROM pago_flow WHERE id = $1::uuid`, [s.pago_flow_id]);
    const transferencia = pagoFlow?.estado !== 'pagado' && esDelEquipo(s) && s.pagado_at ? await pagoManualDe(pool, s.id) : null;
    if (pagoFlow?.estado !== 'pagado' && !transferencia) {
      const motivo = 'no hay un pago confirmado en Flow para esta solicitud';
      await enTransaccion(async (c) => {
        const x = await actualizar(c, id, { doc_estado: 'tarea_manual', doc_error: `No se emite: ${motivo}.` });
        await anotar(c, x, `Factura no emitida: ${motivo}.`);
      });
      return { ok: false, motivo };
    }

    if (!credenciales?.DTE_RUT || !credenciales?.DTE_PASS || !(await puedeUsar(s.organizacion_id))) {
      const motivo = 'la cuenta del SII del sistema no está configurada o no es de esta organización';
      await aTareaManual(id, motivo, { titulo: `Oficina virtual ${s.codigo}: emitir la factura a mano`, descripcion: `No se pudo emitir sola: ${motivo}.\n\n${datosFacturaTexto(s, datos)}` });
      await avisarEquipo(s.organizacion_id, { titulo: `Oficina virtual ${s.codigo}: la factura quedó como tarea`, descripcion: motivo, solicitudId: s.id, prioridad: 'alta' });
      return { ok: false, motivo };
    }

    const clave = candado.claveDeCuenta(credenciales);
    if (candado.cuentaOcupada(clave)) return { reintentar: true, motivo: 'la cuenta del SII está ocupada' };

    // Tomarla: solo una vez, aunque dos procesos lleguen juntos.
    const tomada = await enTransaccion(async (c) => {
      const { rows: [x] } = await c.query(
        `UPDATE ov_solicitud SET doc_estado = 'emitiendo', doc_tomado_at = now(), doc_intentos = doc_intentos + 1
          WHERE id = $1 AND doc_estado = 'pendiente' RETURNING *`, [id]);
      if (x) await anotar(c, x, 'Emitiendo la factura en el SII');
      return x || null;
    });
    if (!tomada) return { omitida: true };
    // Segundo candado (23-10-2026): justo antes de abrir el SII se vuelve a
    // mirar. Una prueba no llega acá (se simula arriba), pero si algo la
    // cambiara en el camino, el robot igual no se abre.
    if (esPrueba(tomada)) {
      await enTransaccion(async (c) => {
        const x = await actualizar(c, id, { doc_estado: 'tarea_manual', doc_error: 'Modo prueba: no se emite documento tributario.' });
        await anotar(c, x, 'Se detuvo la emisión: es una solicitud de prueba.');
      });
      return { ok: false, motivo: 'solicitud de prueba' };
    }

    candado.tomarCuenta(clave, `factura de la oficina virtual ${s.codigo}`, 'Oficina virtual');
    let resultado = null; let error = null;
    try {
      // La empresa del Búnker por su RUT, como la busca el Facturador.
      const { rows: [emp] } = await pool.query(
        `SELECT id FROM empresa WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid LIMIT 1`,
        [tomada.rut_empresa_hash, tomada.organizacion_id]);
      resultado = await robot(datosParaRobot(tomada, datos, tomada.organizacion_id, emp?.id || null), credenciales);
    } catch (e) {
      error = e;
    } finally {
      candado.soltarCuenta(clave);
    }

    if (error || !resultado?.ok || !resultado?.folio) {
      const motivo = String(error?.message || resultado?.error || 'el robot no devolvió folio').slice(0, 400);
      // No alcanzó a entrar al SII: vuelve a la cola y el barrido lo reintenta.
      if (error && SIN_ENTRAR_AL_SII.test(motivo) && (Number(tomada.doc_intentos) || 0) < MAX_INTENTOS_FACTURA) {
        await enTransaccion(async (c) => {
          const x = await actualizar(c, id, { doc_estado: 'pendiente', doc_error: motivo });
          await anotar(c, x, `El robot no alcanzó a entrar al SII (intento ${tomada.doc_intentos} de ${MAX_INTENTOS_FACTURA}): ${motivo} No se emitió nada; se reintenta en el barrido.`);
        });
        return { reintentar: true, motivo };
      }
      await aTareaManual(id, motivo, {
        titulo: `Oficina virtual ${s.codigo}: revisar el SII y emitir la factura`,
        descripcion: `El robot falló: ${motivo}\n\nANTES de emitir, revisa en el SII si la factura alcanzó a salir (el robot pudo caerse después de firmar). Si salió, anota el folio en el expediente; si no, emítela con estos datos:\n\n${datosFacturaTexto(s, datos)}`,
      });
      await avisarEquipo(s.organizacion_id, { titulo: `Oficina virtual ${s.codigo}: falló la factura`, descripcion: motivo, solicitudId: s.id, prioridad: 'alta' });
      return { ok: false, motivo };
    }

    const folio = String(resultado.folio).trim();
    await enTransaccion(async (c) => {
      let x = await actualizar(c, id, { doc_estado: 'emitido', doc_folio: folio, doc_emitido_at: new Date(), doc_error: null });
      await anotar(c, x, `Factura N° ${folio} emitida${resultado.correoEnviado ? ' y enviada al cliente por el SII' : ''}`);
      x = await ligarFacturaAlCrm(c, x, folio);
    });
    // El cliente ya pagó (por Flow o por transferencia): la factura nace PAGADA
    // (Felipe, 22-10-2026).
    const pagada = transferencia ? await pagarConTransferencia(id, deps) : (await pagarConFlow(id)) || (await pagarReemplazo(id, deps));
    return { ok: true, folio, pagada };
  } catch (e) {
    console.error(`❌ [OV] emitirDocumento(${id}):`, e.message);
    return { ok: false, motivo: e.message };
  }
}

// ---------------------------------------------------------------------------
// MODO PRUEBA · la factura simulada (23-10-2026)
// ---------------------------------------------------------------------------
// «Que todo esté ligado a prueba, no se emita nada, solo se envíe el correo»
// (Felipe). El folio «P-NNNN» no existe en el SII y no se parece a uno real.
export const folioDePrueba = (s) => `P-${String(s.numero || 0).padStart(4, '0')}`;

/** El PDF de la factura de prueba: dice en grande que no vale. */
export async function facturaPruebaPdf(s, folio) {
  const PDFDocument = (await import('pdfkit')).default;
  const datos = datosDe(s) || {};
  const doc = new PDFDocument({ size: 'LETTER', margin: 64, info: { Title: `Factura de prueba ${folio}` } });
  const partes = [];
  doc.on('data', (b) => partes.push(b));
  const fin = new Promise((ok) => doc.on('end', ok));
  doc.fontSize(26).fillColor('#b45309').text('PRUEBA — SIN VALIDEZ TRIBUTARIA', { align: 'center' });
  doc.moveDown(0.5).fontSize(11).fillColor('#92400e')
    .text('Documento generado en modo prueba. No fue emitido en el SII y no corresponde a ningún cobro.', { align: 'center' });
  doc.moveDown(1.5).fillColor('#111827').fontSize(16).text(`Factura simulada N° ${folio}`);
  doc.moveDown(0.8).fontSize(11);
  const filas = [
    ['Solicitud', s.codigo],
    ['Razón social', datos.razonSocial || '—'],
    ['RUT', datos.rutEmpresa ? rutParaMostrar(datos.rutEmpresa) : '—'],
    ['Detalle', `Oficina virtual ${planDeSolicitud(s).meses === 12 ? 'anual' : `por ${planDeSolicitud(s).plazo}`} · vigencia ${fechaCorta(dia(s.inicio_vigencia))} al ${fechaCorta(dia(s.fin_vigencia))}`],
    ['Neto', pesos(planDeSolicitud(s).neto)],
    ['Total con IVA', pesos(planDeSolicitud(s).total)],
  ];
  for (const [k, v] of filas) doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(String(v));
  doc.end();
  await fin;
  return Buffer.concat(partes);
}

/** Deja la factura simulada y manda su correo. Nunca abre el SII. */
async function simularFactura(s, folio, deps = {}) {
  try {
    const pdf = await facturaPruebaPdf(s, folio);
    const correos = await import('./correos.js');
    await (deps.correoFactura || correos.correoFacturaSimulada)(s, { folio, pdf });
  } catch (e) {
    console.warn(`⚠️ [OV] ${s.codigo}: no salió el correo de la factura de prueba:`, e.message);
  }
  return { ok: true, folio, simulada: true };
}

/**
 * Después de la factura: la empresa que el robot creó o encontró queda con el
 * plan de la venta (si no tenía), el pago de Flow ligado a su cobro y el cobro
 * con el período que cubre.
 */
export async function ligarFacturaAlCrm(c, s, folio) {
  const { rows: [cobro] } = await c.query(
    `SELECT id, empresa_id FROM cobro_mensual
      WHERE TRIM(folio) = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid
      ORDER BY created_at DESC LIMIT 1`, [folio, s.organizacion_id]);
  if (!cobro) {
    await anotar(c, s, `La factura N° ${folio} no quedó con su cobro en el CRM: revisar en Cobro del Mes.`);
    return s;
  }
  await c.query(
    `UPDATE cobro_mensual
        SET servicio_desde = COALESCE(servicio_desde, $2::date), servicio_hasta = COALESCE(servicio_hasta, $3::date),
            nota_precio = COALESCE(nota_precio, $4)
      WHERE id = $1`,
    [cobro.id, dia(s.inicio_vigencia), dia(s.fin_vigencia), `Oficina virtual online · ${s.codigo}`]);
  if (s.pago_flow_id) {
    await c.query(
      `UPDATE pago_flow SET cobro_id = $2, empresa_id = COALESCE(empresa_id, $3) WHERE id = $1 AND cobro_id IS NULL`,
      [s.pago_flow_id, cobro.id, cobro.empresa_id]);
  }
  const { rows: [emp] } = await c.query(
    `UPDATE empresa e
        SET plan_id = COALESCE(e.plan_id, (SELECT p.id FROM plan p WHERE p.nombre = $2 AND p.organizacion_id IS NOT DISTINCT FROM $3::uuid LIMIT 1)),
            giro = CASE WHEN e.giro IS NULL OR e.giro = 'Por definir' THEN $4 ELSE e.giro END,
            email_corporativo = COALESCE(NULLIF(e.email_corporativo, ''), $5),
            nombre_rep = COALESCE(NULLIF(e.nombre_rep, ''), $6),
            telefono_corporativo = COALESCE(NULLIF(e.telefono_corporativo, ''), $7)
      WHERE e.id = $1
      RETURNING e.id, e.plan_id, e.precio_mensual,
                (SELECT nombre FROM plan WHERE id = e.plan_id) AS plan`,
    [cobro.empresa_id, planDeSolicitud(s).plan, s.organizacion_id, s.giro, s.rep_correo, s.rep_nombre, s.rep_telefono]);
  const x = await actualizar(c, s.id, { empresa_id: cobro.empresa_id });
  if (emp && emp.plan !== planDeSolicitud(s).plan) {
    await anotar(c, x, `La empresa ya tenía el plan «${emp.plan}»: no se cambió. Revisar al darla de alta (la oficina virtual se cobra aparte).`);
  } else if (emp && emp.precio_mensual !== null) {
    await anotar(c, x, 'La empresa tiene honorario propio: el Cobro del Mes le cobraría todos los meses. Revisar al darla de alta.');
  } else {
    await anotar(c, x, `Empresa ligada en el CRM con el plan «${planDeSolicitud(s).plan}»; el pago de Flow quedó ligado a la factura N° ${folio} para aprobarlo en «Pagos por aprobar».`);
  }
  return x;
}

/**
 * LA FACTURA DE UNA VENTA YA PAGADA, PAGADA · 22-10-2026
 * «Como está pagada, debería ser una factura ya pagada» (Felipe). Usa la MISMA
 * aprobación de la bandeja de Bancos (pagosFlow.aprobar): cobro PAGADA con la
 * fecha y el medio de Flow, la conciliación con el pago, y el pago de Flow
 * aprobado. Así no queda nada suelto en «Pagos por aprobar». El visto bueno lo
 * da el propio pago confirmado por Flow (firmado con nuestra clave), contra la
 * factura que se emitió para él: no hay nada que adivinar.
 * Nunca lanza: si falla, la factura queda en «Pagos por aprobar» como antes.
 */
export async function pagarConFlow(id, { aprobar = null } = {}) {
  try {
    const { rows: [s] } = await pool.query(
      `SELECT s.codigo, s.organizacion_id, s.pago_flow_id, s.doc_folio, p.estado AS pago_estado, p.revision, p.monto,
              (SELECT c.id FROM cobro_mensual c WHERE TRIM(c.folio) = TRIM(s.doc_folio)
                  AND c.organizacion_id IS NOT DISTINCT FROM s.organizacion_id ORDER BY c.created_at DESC LIMIT 1) AS cobro_id
         FROM ov_solicitud s JOIN pago_flow p ON p.id = s.pago_flow_id
        WHERE s.id = $1::uuid`, [id]);
    if (!s || !s.doc_folio || !s.cobro_id || s.pago_estado !== 'pagado') return false;
    if (s.revision !== 'por_revisar') return false;          // alguien ya lo revisó en la bandeja
    const fn = aprobar || (await import('../flow/pagosFlow.js')).aprobar;
    await fn({
      organizacionId: s.organizacion_id, usuario: { id: null, nombre: 'Sistema · oficina virtual (pagado por Flow)' },
      origen: 'flow', id: s.pago_flow_id, aplicaciones: [{ cobroId: s.cobro_id, monto: Number(s.monto) }],
      via: 'orden', confianza: 'exacta', nota: `Venta online ${s.codigo}: factura N° ${s.doc_folio} emitida contra el pago de Flow.`,
    });
    await enTransaccion(async (c) => {
      const { rows: [x] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1', [id]);
      await anotar(c, x, `Factura N° ${s.doc_folio} marcada PAGADA con el pago de Flow (conciliada en «Pagos por aprobar»).`);
    });
    return true;
  } catch (e) {
    console.warn(`⚠️ [OV] ${id}: la factura no quedó pagada sola:`, e.message);
    return false;
  }
}

/**
 * La factura de un contrato del equipo pagado por TRANSFERENCIA queda PAGADA,
 * con ese medio y la fecha que se registró (17-11-2026). Lo mismo que hace
 * «Marcar pagada» en el Cobro del Mes, sin tocar la bandeja de Flow.
 * Nunca lanza: si falla, la factura queda pendiente y se marca a mano.
 */
export async function pagarConTransferencia(id, deps = {}) {
  try {
    const { rows: [s] } = await pool.query(
      `SELECT s.id, s.codigo, s.estado, s.organizacion_id, s.doc_folio, s.pagado_at, s.razon_social,
              (SELECT c.id FROM cobro_mensual c WHERE TRIM(c.folio) = TRIM(s.doc_folio)
                  AND c.organizacion_id IS NOT DISTINCT FROM s.organizacion_id ORDER BY c.created_at DESC LIMIT 1) AS cobro_id
         FROM ov_solicitud s WHERE s.id = $1::uuid`, [id]);
    if (!s || !s.doc_folio || !s.cobro_id || !s.pagado_at) return false;
    const pm = await pagoManualDe(pool, id);
    if (!pm) return false;
    const fn = deps.pagarCobro || (await import('../flow/pagosFlow.js')).pagarCobro;
    await fn({
      organizacionId: s.organizacion_id, usuario: { id: pm.usuario_id || null, nombre: pm.actor }, cobroId: s.cobro_id,
      medio: 'transferencia', fecha: dia(s.pagado_at), pagadoPor: s.razon_social,
      nota: `Oficina virtual ${s.codigo}: ${pm.detalle}`.slice(0, 500),
    });
    await enTransaccion((c) => anotar(c, s, `Factura N° ${s.doc_folio} marcada PAGADA por transferencia (registrada por ${pm.actor}).`));
    return true;
  } catch (e) {
    console.warn(`⚠️ [OV] ${id}: la factura no quedó pagada sola (transferencia):`, e.message);
    return false;
  }
}

// ---------------------------------------------------------------------------
// ANULAR LA FACTURA DESDE EL CONTRATO (04-12-2026): «debería poder del mismo
// panel anular la factura y editar el documento» (Felipe). Emite la nota de
// crédito con el MISMO robot de Facturación. La factura nueva sale al guardar y
// reenviar el contrato corregido, con el pago que el cliente ya hizo.
//   · una factura se anula una sola vez: si ya tiene nota de crédito, se toma esa;
//   · si el robot falla después de firmar, no se reintenta a ciegas.
// ---------------------------------------------------------------------------
export const FACTURA_ANULADA = 'Factura anulada';
const ANULACION_DUDOSA = 'Anulación sin confirmar';
/** Anulada desde el contrato y todavía sin la factura nueva. */
export const facturaAnulada = (s) => s?.doc_estado === 'tarea_manual' && !s.doc_folio && String(s.doc_error || '').startsWith(FACTURA_ANULADA);

const robotNota = async (datos, credenciales) => {
  const { emitirNotaCDPuppeteer } = await import('../../components/facturacion/scripts/nota_credito_debito.mjs');
  return emitirNotaCDPuppeteer(datos, credenciales);
};
const notaQueAnula = async (folio, organizacionId) => {
  const { rows: [n] } = await pool.query(
    `SELECT d.folio FROM documentos_emitidos d LEFT JOIN empresa e ON e.id = d.empresa_id
      WHERE d.tipo_dte = 61 AND d.cod_ref = 1 AND d.folio_ref = $1 AND d.tipo_dte_ref = 33
        AND (d.empresa_id IS NULL OR e.organizacion_id IS NOT DISTINCT FROM $2::uuid)
      ORDER BY d.fecha_emision LIMIT 1`, [String(folio).replace(/\D/g, '') || null, organizacionId]);
  return n ? String(n.folio) : null;
};

export async function anularFactura(organizacionId, id, usuario, { revisadoSii = false, ...deps } = {}) {
  if (usuario?.rol !== 'Administrador') throw new ErrorOv('Solo un administrador puede anular una factura.', 403);
  const leer = async () => {
    const { rows: [s] } = await pool.query(
      'SELECT * FROM ov_solicitud WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid', [id, organizacionId]);
    if (!s || !esDelEquipo(s)) throw new ErrorOv('No existe ese contrato.', 404);
    if (!['aceptada', 'en_firma'].includes(s.estado)) throw new ErrorOv('La factura se anula desde acá solo mientras el cliente no haya firmado.', 409);
    if (facturaAnulada(s)) throw new ErrorOv('La factura de este contrato ya está anulada.', 409);
    if (s.doc_estado !== 'emitido' || !s.doc_folio) throw new ErrorOv('Este contrato no tiene una factura emitida.', 409);
    return s;
  };
  const cerrar = (s, nota) => enTransaccion(async (c) => {
    const texto = `${FACTURA_ANULADA}: N° ${s.doc_folio}${nota ? ` con la nota de crédito N° ${nota}` : ' (modo prueba)'}. La nueva sale al guardar y reenviar el contrato.`;
    const x = await actualizar(c, s.id, { doc_estado: 'tarea_manual', doc_folio: null, doc_emitido_at: null, doc_error: texto });
    await anotar(c, x, texto, { actor: usuario?.nombre || 'Equipo', usuarioId: usuario?.usuarioId || null });
    return { folio: s.doc_folio, nota };
  });

  let s = await leer();
  if (esPrueba(s)) return cerrar(s, null);
  const credenciales = (deps.credenciales || credencialesDelSistema)();
  if (!credenciales?.DTE_RUT || !credenciales?.DTE_PASS || !(await (deps.puedeUsarCuenta || puedeUsarCuentaDelSistema)(organizacionId))) {
    throw new ErrorOv('La cuenta del SII del sistema no está configurada o no es de esta organización.', 409);
  }
  const candado = deps.candado || { claveDeCuenta, cuentaOcupada, tomarCuenta, soltarCuenta };
  const clave = candado.claveDeCuenta(credenciales);
  if (candado.cuentaOcupada(clave)) throw new ErrorOv('El SII está ocupado con otra emisión. Vuelve a intentar en unos minutos.', 409);
  candado.tomarCuenta(clave, `anular la factura ${s.doc_folio}`, usuario?.nombre || null);
  let nota;
  try {
    s = await leer();
    nota = await notaQueAnula(s.doc_folio, organizacionId);
    if (!nota) {
      if (String(s.doc_error || '').startsWith(ANULACION_DUDOSA) && !revisadoSii) {
        throw new ErrorOv(`El intento anterior quedó a medias. Revisa en el SII si salió la nota de crédito de la factura ${s.doc_folio}; si no salió, vuelve a intentar.`, 409, { revisarSii: true });
      }
      const datos = datosDe(s);
      const [rutReceptor, dvReceptor] = cleanRut(datos.rutEmpresa).split('-');
      try {
        const r = await (deps.robotNota || robotNota)({
          empresa_id: 'SIN_ID', tipo_documento: 61, rutReceptor, dvReceptor, razonSocial: datos.razonSocial,
          producto: { precio: String(Math.round(Number(s.monto))) }, organizacion_id: organizacionId,
          referencia: { folio: s.doc_folio, tipo_dte: 33, codigo: '1', razon: 'ANULA DOCUMENTO' },
        }, credenciales);
        if (!r?.ok || !r.folio) throw Object.assign(new Error('el robot no devolvió el folio de la nota'), { enviadoAlSii: true });
        nota = String(r.folio);
      } catch (e) {
        console.error(`❌ [OV] ${s.codigo}: anular la factura ${s.doc_folio}:`, e.message);
        if (!e.enviadoAlSii) throw new ErrorOv(`El SII no respondió y la factura ${s.doc_folio} sigue igual. Vuelve a intentar.`, 502);
        await enTransaccion(async (c) => {
          const x = await actualizar(c, s.id, { doc_error: `${ANULACION_DUDOSA}: revisar en el SII si salió la nota de crédito.` });
          await anotar(c, x, `La anulación de la factura N° ${s.doc_folio} quedó a medias: revisar en el SII si salió la nota de crédito.`);
        });
        throw new ErrorOv(`La anulación quedó a medias: revisa en el SII si salió la nota de crédito de la factura ${s.doc_folio} antes de repetir.`, 502, { revisarSii: true });
      }
    }
  } finally {
    candado.soltarCuenta(clave);
  }
  const r = await cerrar(s, nota);
  // El cobro viejo pasa a ANULADA al tiro, sin esperar el barrido.
  const sincronizar = deps.sincronizar || (async (o) => (await import('../../controllers/cobros.controllers.js')).sincronizarAnulaciones(o));
  await sincronizar(organizacionId).catch((e) => console.error('⚠️ La nota se emitió pero no se aplicó al cobro todavía:', e.message));
  return r;
}

/**
 * La factura que reemplaza a una anulada, con el pago de Flow ya aprobado contra
 * la anterior: queda PAGADA. Si no, al cliente le llegarían recordatorios por
 * algo que ya pagó. Nunca lanza.
 */
async function pagarReemplazo(id, deps = {}) {
  try {
    const { rows: [s] } = await pool.query(
      `SELECT s.id, s.codigo, s.estado, s.organizacion_id, s.doc_folio, s.pagado_at, s.razon_social, s.monto, p.monto AS pagado,
              (SELECT e.detalle FROM ov_evento e WHERE e.solicitud_id = s.id AND e.detalle LIKE $2 ORDER BY e.created_at DESC LIMIT 1) AS anulada,
              (SELECT c.id FROM cobro_mensual c WHERE TRIM(c.folio) = TRIM(s.doc_folio)
                  AND c.organizacion_id IS NOT DISTINCT FROM s.organizacion_id ORDER BY c.created_at DESC LIMIT 1) AS cobro_id
         FROM ov_solicitud s JOIN pago_flow p ON p.id = s.pago_flow_id
        WHERE s.id = $1::uuid AND p.estado = 'pagado' AND p.revision = 'aprobado'`, [id, `${FACTURA_ANULADA}%`]);
    if (!s?.anulada || !s.cobro_id || Math.round(Number(s.pagado)) !== Math.round(Number(s.monto))) return false;
    const fn = deps.pagarCobro || (await import('../flow/pagosFlow.js')).pagarCobro;
    await fn({
      organizacionId: s.organizacion_id, usuario: { id: null, nombre: 'Sistema · oficina virtual' }, cobroId: s.cobro_id,
      medio: 'otro', fecha: dia(s.pagado_at), pagadoPor: s.razon_social,
      nota: `Pagada por Flow en ${s.codigo}. ${s.anulada}`.slice(0, 500),
    });
    await pool.query(`UPDATE cobro_mensual SET medio_pago = 'flow' WHERE id = $1 AND medio_pago = 'otro'`, [s.cobro_id]);
    await enTransaccion((c) => anotar(c, s, `Factura N° ${s.doc_folio} marcada PAGADA: reemplaza a la anulada y usa el mismo pago de Flow.`));
    return true;
  } catch (e) {
    console.warn(`⚠️ [OV] ${id}: la factura nueva no quedó pagada sola:`, e.message);
    return false;
  }
}

/**
 * REINTENTAR LA FACTURA desde el módulo (22-10-2026). Solo con el visto bueno de
 * quien revisó en el SII que la anterior NO salió: el robot pudo caerse
 * después de firmar, y reintentar a ciegas emitiría dos facturas.
 */
export async function reintentarFactura(organizacionId, id, usuario, { revisadoSii = false, emitir = null } = {}) {
  if (!revisadoSii) {
    throw new ErrorOv('Antes de reintentar, revisa en el SII que la factura no haya salido y confírmalo.', 400);
  }
  const s = await enTransaccion(async (c) => {
    const { rows: [x] } = await c.query(
      `SELECT * FROM ov_solicitud WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE`, [id, organizacionId]);
    const falla = (m, st = 409) => { throw new ErrorOv(m, st); };
    if (!x) falla('No existe esa solicitud.', 404);
    if (esPrueba(x)) falla('Es una solicitud de prueba: no se emite factura.');
    if (x.doc_tipo !== 'factura') falla('A esta solicitud no le corresponde factura.');
    if (!['error', 'tarea_manual'].includes(x.doc_estado)) falla(x.doc_estado === 'emitido' ? `Ya tiene la factura N° ${x.doc_folio}.` : 'La factura ya se está emitiendo.');
    if (['devolucion_solicitada', 'devuelta', 'rechazada'].includes(x.estado)) falla('La solicitud no siguió: no se emite factura.');
    const y = await actualizar(c, x.id, { doc_estado: 'pendiente', doc_error: null });
    await anotar(c, y, `Reintento de la factura pedido por ${usuario?.nombre || 'el equipo'} (revisó en el SII que la anterior no salió).`,
      { actor: usuario?.nombre || 'Equipo', usuarioId: usuario?.usuarioId || null });
    return y;
  });
  // El robot tarda un minuto: no se espera. La pantalla vuelve a mirar el estado.
  const lanzar = emitir || ((sid) => emitirDocumento(sid));
  setImmediate(() => { Promise.resolve(lanzar(s.id)).catch((e) => console.error(`❌ [OV] ${s.codigo}: reintento de la factura:`, e.message)); });
  return s;
}

/** Barrido: lo pendiente que no salió (cuenta ocupada) y lo que quedó colgado. */
export async function barridoDocumentos(deps = {}) {
  // Colgados en «emitiendo» (el servidor se reinició a mitad del robot): no se
  // sabe si la factura salió. No se reintenta: se manda a revisar.
  const { rows: colgados } = await pool.query(
    `SELECT id, codigo FROM ov_solicitud WHERE doc_estado = 'emitiendo' AND doc_tomado_at < now() - make_interval(mins => $1)`,
    [MINUTOS_EMITIENDO]);
  for (const s of colgados) {
    await enTransaccion(async (c) => {
      const { rows: [x] } = await c.query(`SELECT * FROM ov_solicitud WHERE id = $1 AND doc_estado = 'emitiendo' FOR UPDATE`, [s.id]);
      if (!x) return;
      const y = await actualizar(c, x.id, { doc_estado: 'error', doc_error: 'La emisión quedó interrumpida.' });
      await anotar(c, y, 'La emisión de la factura quedó interrumpida: revisar en el SII si salió.');
      await crearTarea(c, {
        organizacionId: x.organizacion_id, prioridad: 'alta',
        titulo: `Oficina virtual ${x.codigo}: revisar el SII (emisión interrumpida)`,
        descripcion: `El servidor se detuvo mientras el robot emitía la factura. Revisa en el SII si salió: si salió, anota el folio; si no, emítela.\n\n${datosFacturaTexto(x, datosDe(x))}`,
      });
    }).catch((e) => console.error('❌ [OV] barrido de documentos:', e.message));
  }
  const { rows } = await pool.query(
    `SELECT id FROM ov_solicitud WHERE doc_estado = 'pendiente' AND doc_tipo = 'factura' ORDER BY aceptado_at NULLS LAST LIMIT 5`);
  const resultados = [];
  // De a una: el robot ocupa la cuenta del SII y un navegador.
  for (const { id } of rows) resultados.push(await emitirDocumento(id, deps));
  return { colgados: colgados.length, intentadas: rows.length, resultados };
}
