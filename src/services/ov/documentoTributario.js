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
import { PRECIO_NETO, PRECIO_TOTAL, PLAN_OV_ONLINE, fechaCorta, pesos, rutParaMostrar } from '../../lib/ovSolicitud.js';
import { enTransaccion, actualizar, anotar, datosDe, dia, esPrueba } from './solicitudes.js';
import { crearTarea, avisarEquipo } from './avisos.js';

export const MINUTOS_EMITIENDO = 20;
const ESTADOS_SIN_FACTURA = ['devolucion_solicitada', 'devuelta', 'rechazada'];

/** Lo que recibe el robot (mismo formato que el formulario de factura). */
export function datosParaRobot(s, datos, organizacionId) {
  const [cuerpo, dv] = cleanRut(datos.rutEmpresa).split('-');
  const inicio = dia(s.inicio_vigencia); const fin = dia(s.fin_vigencia);
  return {
    empresa_id: 'EXTERNO',
    organizacion_id: organizacionId,
    tipo_documento: '33',
    rutReceptor: cuerpo,
    dvReceptor: dv,
    razonSocial: datos.razonSocial,
    contactoReceptor: datos.repCorreo,
    ciudadEmisor: 'Santiago',
    ciudadReceptor: 'Santiago',
    periodoServicio: (dia(s.fecha_contrato) || '').slice(0, 7) || null,
    producto: {
      nombre: 'Oficina virtual anual',
      cantidad: '1',
      unidad: '1',
      precio: String(PRECIO_NETO),
      descripcion: `Subarriendo de oficina virtual para domicilio tributario en Padre Mariano 103, oficina 201, Providencia. Vigencia del ${fechaCorta(inicio)} al ${fechaCorta(fin)}. Solicitud ${s.codigo}.`,
    },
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

const datosFacturaTexto = (s, datos) => [
  `Razón social: ${datos.razonSocial}`,
  `RUT: ${rutParaMostrar(datos.rutEmpresa)}`,
  `Giro: ${datos.giro} (código ${datos.codigoActividad})`,
  `Correo: ${datos.repCorreo}`,
  `Monto: ${pesos(PRECIO_NETO)} neto + IVA = ${pesos(PRECIO_TOTAL)} (ya pagado por Flow)`,
  `Detalle: Oficina virtual anual, vigencia ${fechaCorta(dia(s.inicio_vigencia))} al ${fechaCorta(dia(s.fin_vigencia))}, solicitud ${s.codigo}.`,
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
      // Una solicitud de prueba nunca llega al SII (modo prueba, 21-10-2026).
      if (esPrueba(x)) {
        await actualizar(c, x.id, { doc_estado: 'tarea_manual', doc_error: 'Modo prueba: no se emite documento tributario.' });
        return null;
      }
      if (ESTADOS_SIN_FACTURA.includes(x.estado)) {
        await actualizar(c, x.id, { doc_estado: 'tarea_manual', doc_error: 'La solicitud no siguió: no se emite factura.' });
        return null;
      }
      return x;
    });
    if (!s) return { omitida: true };
    const datos = datosDe(s);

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

    candado.tomarCuenta(clave, `factura de la oficina virtual ${s.codigo}`, 'Oficina virtual');
    let resultado = null; let error = null;
    try {
      resultado = await robot(datosParaRobot(tomada, datos, tomada.organizacion_id), credenciales);
    } catch (e) {
      error = e;
    } finally {
      candado.soltarCuenta(clave);
    }

    if (error || !resultado?.ok || !resultado?.folio) {
      const motivo = String(error?.message || resultado?.error || 'el robot no devolvió folio').slice(0, 400);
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
    return { ok: true, folio };
  } catch (e) {
    console.error(`❌ [OV] emitirDocumento(${id}):`, e.message);
    return { ok: false, motivo: e.message };
  }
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
    [cobro.empresa_id, PLAN_OV_ONLINE, s.organizacion_id, s.giro, s.rep_correo, s.rep_nombre, s.rep_telefono]);
  const x = await actualizar(c, s.id, { empresa_id: cobro.empresa_id });
  if (emp && emp.plan !== PLAN_OV_ONLINE) {
    await anotar(c, x, `La empresa ya tenía el plan «${emp.plan}»: no se cambió. Revisar al darla de alta (la oficina virtual se cobra aparte).`);
  } else if (emp && emp.precio_mensual !== null) {
    await anotar(c, x, 'La empresa tiene honorario propio: el Cobro del Mes le cobraría todos los meses. Revisar al darla de alta.');
  } else {
    await anotar(c, x, `Empresa ligada en el CRM con el plan «${PLAN_OV_ONLINE}»; el pago de Flow quedó ligado a la factura N° ${folio} para aprobarlo en «Pagos por aprobar».`);
  }
  return x;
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
