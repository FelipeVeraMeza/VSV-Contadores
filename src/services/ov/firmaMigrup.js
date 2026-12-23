// OFICINA VIRTUAL · EL ROBOT QUE ENVÍA A FIRMA EN MIGRUP · 04-11-2026
// ----------------------------------------------------------------------------
// Sigue el patrón de la factura (documentoTributario.js). Cuando el cliente acepta,
// sube el contrato a MiGrup con los dos firmantes, Matías firma con su certificado
// y el cliente recibe el correo de MiGrup.
//
// APAGADO POR DEFECTO: solo corre con MIGRUP_AUTOMATICO=1. Enviar firma con el
// certificado de Matías (Ley 19.799) y gasta un documento del plan. Apagado, todo
// sigue en el modo guiado de siempre: la tarea queda y Matías lo hace a mano.
//
// LA REGLA QUE NO SE NEGOCIA: un contrato se envía como máximo UNA vez.
//   · `migrup_estado` pasa de 'pendiente' a 'enviando' con un UPDATE condicional.
//   · Antes de llamar a ProcesoFirmaDocumentos no existe ningún documento: un login
//     o una caída se reintenta en el barrido, hasta MAX_INTENTOS.
//   · Desde esa llamada no se sabe si firmó: NUNCA se reintenta. Queda en 'error',
//     con la tarea abierta y el aviso de revisar MiGrup antes de enviarlo a mano.
//   · Un dato malo (nombre sin apellido, firmas que no se reconocen) tampoco se
//     reintenta, porque daría lo mismo: va directo a la tarea.
//
// SOLO LO QUE SE TOCÓ SE REINTENTA: el barrido exige `migrup_tomado_at`. Si no, al
// encender el robot saldrían solas todas las solicitudes antiguas que Matías dejó
// en «aceptada», quizá ya enviadas a mano.
//
// MODO PRUEBA: una PRUEBA-… o OV_MODO_PRUEBA=1 NUNCA abre MiGrup. Se simula, y se
// vuelve a mirar justo antes de enviar, sobre la fila ya tomada.
//
// LA EXCEPCIÓN, MIGRUP_EN_PRUEBA=1 (05-11-2026, pedido de Felipe para ver el flujo
// entero en vivo): una PRUEBA-… SÍ va a MiGrup, pero con el contrato regenerado
// con la marca «PRUEBA — NO FIRMAR» en cada página. Si la marca no aparece en el
// PDF, no sale. Solo vale para las PRUEBA-…: una solicitud real con
// OV_MODO_PRUEBA=1 se sigue simulando. Firma de verdad con el certificado de
// Matías y gasta un documento del plan: se anula a mano en MiGrup después.
//
// FASE 2 · barridoFirmados: revisa en MiGrup los contratos en firma y, cuando
// están Finalizados, descarga el PDF firmado y sigue como si alguien lo hubiera
// subido a mano (subirFirmado: correo final + alta en el CRM). Uno rechazado o
// cancelado allá queda en 'error' con aviso.
// ============================================================================
import { pool } from '../../database/db.js';
import { decrypt } from '../../utils/crypto.js';
import { puedeUsarCuentaDelSistema } from '../../utils/credencialesFacturacion.js';
import { cuentaOcupada, tomarCuenta, soltarCuenta } from '../../utils/candadoSii.js';
import { nombreDocumento, posicionFirmas, rutParaMigrup, separarNombre } from '../../lib/ovFirmasMigrup.js';
import { nombreDelClienteFila, nombreOfvMigrup, esNombreOfvDe } from '../../lib/ovNombreArchivo.js';
import { enTransaccion, actualizar, anotar, transicionar, esPrueba, datosDe, dia, ErrorOv } from './solicitudes.js';
import { generarContratoPdf } from './contratoPdf.js';
import { ESTADO_MIGRUP } from '../migrup/cliente.js';
import { avisarEquipo } from './avisos.js';

export const MAX_INTENTOS = 3;
export const MINUTOS_ENVIANDO = 20;
const REPRESENTANTE = 'MATÍAS IGNACIO OLIVOS BUSTAMANTE';

const activo = (deps) => deps.activo ?? process.env.MIGRUP_AUTOMATICO === '1';
// PRIMERO EL PAGO (16-12-2026). «El tipo paga y se hace el contrato» (Felipe).
// Un contrato del equipo sube a MiGrup recién cuando está pagado: mientras
// tanto el cliente tiene el PDF y el enlace de Flow, y corregirlo no deja nada
// vivo en MiGrup que haya que anular. Lo pagado por transferencia («Ya pagó»)
// sube al tiro. La landing ya cobraba antes de aceptar: no cambia.
export const esperaElPago = (s) => s?.origen === 'equipo' && !s.pagado_at;
const enPrueba = (s, deps) => esPrueba(s) || (deps.modoPrueba ?? process.env.OV_MODO_PRUEBA === '1');
const pruebaReal = (s, deps) => esPrueba(s) && (deps.enPruebaReal ?? process.env.MIGRUP_EN_PRUEBA === '1');
const simular = (s, deps) => enPrueba(s, deps) && !pruebaReal(s, deps);
export const MARCA_PRUEBA = 'PRUEBA — NO FIRMAR';
const sinTildes = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const credencialesMigrup = () => ({
  run: process.env.MIGRUP_RUN, clave: process.env.MIGRUP_CLAVE, claveFirma: process.env.MIGRUP_CLAVE_FIRMA,
});
const CANDADO = { cuentaOcupada, tomarCuenta, soltarCuenta };
const claveCandado = (cred) => `migrup:${String(cred?.run || '').replace(/[^0-9kK]/gi, '')}`;

async function abrirSesionPorDefecto() {
  const { abrirSesionMigrup } = await import('../migrup/cliente.js');
  return abrirSesionMigrup();
}
async function leerPdfPorDefecto(pdf) {
  const { leerUltimaPagina } = await import('../migrup/leerPdf.js');
  return leerUltimaPagina(pdf);
}

async function cerrarTarea(c, tareaId) {
  if (!tareaId) return;
  await c.query(
    `UPDATE tarea SET estado = 'completada', completed_at = now() WHERE id = $1 AND estado NOT IN ('completada', 'cancelada')`,
    [tareaId]);
}

// 05-11-2026, Felipe: al enviar, la tarea NO se cierra. Pasa a «esperando la
// firma del cliente» y se cierra cuando la fase 2 ve el documento Finalizado.
const TITULO_ENVIAR = 'enviar el contrato a firma en MiGrup';
const TITULO_ESPERANDO = 'esperando la firma del cliente en MiGrup';
const TITULO_FUERA = 'el documento quedó rechazado o cancelado en MiGrup';
// El seguimiento parte cuando sale el correo de MiGrup (Felipe, 05-11-2026):
// la tarea vence DIAS_PARA_FIRMAR días después del envío.
export const DIAS_PARA_FIRMAR = 3;

async function tareaEsperandoFirma(c, s) {
  if (!s.tarea_id) return;
  const nota = `✅ El robot lo envió a MiGrup el ${new Date().toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}. Matías ya firmó; falta la firma de ${s.rep_nombre} (${s.rep_correo}). `
    + 'Cuando firme, el sistema descarga el PDF y manda el correo final solo. Si pasan los días, reenvía la invitación desde MiGrup.\n\n';
  await c.query(
    `UPDATE tarea SET titulo = replace(titulo, $2, $3), descripcion = $4 || descripcion,
            vence_at = now() + make_interval(days => $5)
      WHERE id = $1 AND estado NOT IN ('completada', 'cancelada')`,
    [s.tarea_id, TITULO_ENVIAR, TITULO_ESPERANDO, nota, DIAS_PARA_FIRMAR]);
}

/** Queda para una persona: la tarea del modo guiado sigue abierta, con el motivo. */
async function aTareaManual(id, motivo, { aviso }) {
  const s = await enTransaccion(async (c) => {
    const { rows: [x] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [id]);
    const y = await actualizar(c, id, { migrup_estado: 'error', migrup_error: String(motivo).slice(0, 500) });
    await anotar(c, y, `Contrato no enviado por el robot de MiGrup: ${motivo}. ${aviso}`);
    if (x.tarea_id) {
      await c.query(`UPDATE tarea SET descripcion = $2 || descripcion WHERE id = $1`,
        [x.tarea_id, `⚠️ El robot no pudo enviarlo: ${motivo}. ${aviso}\n\n`]);
    }
    return y;
  });
  await avisarEquipo(s.organizacion_id, {
    titulo: `Oficina virtual ${s.codigo}: falló el envío a MiGrup`, descripcion: `${motivo}. ${aviso}`, solicitudId: s.id, prioridad: 'alta',
  });
}

// El nombre con que el contrato va (y se busca) en MiGrup.
// «OFV-» + la razón social COMPLETA + el número («OFV-FERNANDO FERRUZOLA
// CONSTRUCCIONES SPA 2837.pdf»), pedido de Felipe (16 y 22-12-2026): con el puro
// código, o abreviada, no se sabía de quién era. El 03-12 se
// había vuelto al código por un 500 de MiGrup con el cliente en el nombre, pero
// después hubo 500 con el puro código (OV-2026-2509, 2555, 2837): no era el
// nombre. MIGRUP_NOMBRE_CODIGO=1 vuelve al código si hiciera falta.
// Un contrato corregido lleva su versión («…2837B.pdf», «OV-2026-0594-2.pdf»):
// el id se busca por el nombre, y con el mismo tomaría el documento ya anulado.
export const nombreEnMigrup = (s, version) => (process.env.MIGRUP_NOMBRE_CODIGO === '1'
  ? (Number(version) > 1 ? nombreDocumento(`${s.codigo}-${version}`) : nombreDocumento(s.codigo))
  : nombreOfvMigrup(s.codigo, nombreDelClienteFila(s), { version }));

const NADA_SALIO = 'No se envió nada: sigue la tarea manual.';
const REVISAR_MIGRUP = 'Revisa en MiGrup si alcanzó a salir ANTES de enviarlo a mano: Matías pudo haber firmado.';

/**
 * Envía el contrato del expediente si le toca. Nunca lanza.
 * `deps` permite probarlo con un MiGrup de mentira (qa/casos/ov-firma-robot.test.mjs).
 */
export async function enviarAFirma(id, deps = {}) {
  if (!activo(deps)) return { omitida: true, motivo: 'MIGRUP_AUTOMATICO está apagado' };
  const candado = deps.candado || CANDADO;
  const cred = (deps.credenciales || credencialesMigrup)();
  const clave = claveCandado(cred);
  let candadoTomado = false;
  try {
    // 1 · ¿Le toca? Una prueba se simula aquí mismo y nunca sigue adelante.
    const s = await enTransaccion(async (c) => {
      const { rows: [x] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [id]);
      if (!x || x.estado !== 'aceptada' || x.migrup_estado !== 'pendiente') return null;
      if (esperaElPago(x)) return { esperaPago: true };
      if (simular(x, deps)) {
        const y = await transicionar(c, x, 'en_firma', {
          actor: 'Sistema', detalle: 'Modo prueba: no se envió a MiGrup',
          campos: { migrup_estado: 'enviado', migrup_enviado_at: new Date(), migrup_id: `P-${String(x.numero || 0).padStart(4, '0')}`, migrup_error: null },
        });
        await cerrarTarea(c, x.tarea_id);
        return { simulada: y };
      }
      return x;
    });
    if (!s) return { omitida: true };
    if (s.esperaPago) return { omitida: true, esperaPago: true, motivo: 'sube a MiGrup cuando esté pagado' };
    if (s.simulada) return { ok: true, simulada: true, id: s.simulada.migrup_id };

    // El certificado es de Matías: una solicitud de otra organización no se firma con él.
    const motivoCuenta = !cred?.run || !cred?.clave || !cred?.claveFirma
      ? 'faltan las variables MIGRUP_RUN, MIGRUP_CLAVE o MIGRUP_CLAVE_FIRMA'
      : (await (deps.puedeUsarCuenta || puedeUsarCuentaDelSistema)(s.organizacion_id)) ? null
        : 'la cuenta de MiGrup no es de esta organización';
    if (motivoCuenta) {
      await aTareaManual(id, motivoCuenta, { aviso: NADA_SALIO });
      return { ok: false, motivo: motivoCuenta };
    }

    // 2 · La cuenta: si dos aceptaciones llegan juntas, no se abren dos sesiones.
    if (candado.cuentaOcupada(clave) || candado.tomarCuenta(clave, `firma de ${s.codigo}`, 'Oficina virtual') === false) {
      await pool.query(`UPDATE ov_solicitud SET migrup_tomado_at = now() WHERE id = $1 AND migrup_estado = 'pendiente'`, [id]);
      return { reintentar: true, motivo: 'la cuenta de MiGrup está ocupada' };
    }
    candadoTomado = true;

    // 3 · Tomarlo: solo una vez, aunque dos procesos lleguen juntos.
    const tomada = await enTransaccion(async (c) => {
      const { rows: [x] } = await c.query(
        `UPDATE ov_solicitud SET migrup_estado = 'enviando', migrup_tomado_at = now(), migrup_error = NULL
          WHERE id = $1 AND migrup_estado = 'pendiente' AND estado = 'aceptada'
            AND (origen IS DISTINCT FROM 'equipo' OR pagado_at IS NOT NULL) RETURNING *`, [id]);
      if (x) await anotar(c, x, 'Enviando el contrato a firma en MiGrup');
      return x || null;
    });
    if (!tomada) return { omitida: true };

    // Segundo candado: justo antes de abrir MiGrup se vuelve a mirar la fila tomada.
    if (simular(tomada, deps)) {
      await enTransaccion(async (c) => {
        const x = await actualizar(c, id, { migrup_estado: 'pendiente' });
        await anotar(c, x, 'Se detuvo el envío: es una solicitud de prueba.');
      });
      return { ok: false, motivo: 'solicitud de prueba' };
    }

    // 4 · Los datos. Un error acá da lo mismo en cada intento: va a la tarea.
    let datos;
    try {
      const { rows: [doc] } = await pool.query(
        `SELECT contenido, version FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'aceptado' ORDER BY version DESC LIMIT 1`, [id]);
      if (!doc) throw new Error('no está el contrato aceptado');
      let pdf = Buffer.from(doc.contenido);
      // Una prueba que va de verdad a MiGrup sale con la marca, nunca con el
      // contrato limpio: es el mismo contrato (mismos datos y fechas), regenerado.
      const conMarca = pruebaReal(tomada, deps);
      if (conMarca) {
        const d = datosDe(tomada);
        if (!d) throw new Error('la solicitud de prueba no tiene los datos del contrato');
        ({ pdf } = await generarContratoPdf({
          ...d, fechaContrato: dia(tomada.fecha_contrato), inicioVigencia: dia(tomada.inicio_vigencia), finVigencia: dia(tomada.fin_vigencia),
        }, { marca: MARCA_PRUEBA }));
      }
      const pagina = await (deps.leerPdf || leerPdfPorDefecto)(pdf);
      // pdfjs parte la marca en trozos («PRUEBA — NO» y «FIRMAR»): se busca en el texto unido.
      if (conMarca && !sinTildes((pagina.items || []).map((i) => i.str).join(' ')).replace(/\s+/g, ' ').includes('NO FIRMAR')) {
        throw new Error('el contrato de prueba no lleva la marca «PRUEBA — NO FIRMAR»');
      }
      const firmas = posicionFirmas({ ...pagina, representante: REPRESENTANTE, cliente: tomada.rep_nombre });
      datos = {
        pdf,
        firmas,
        nombre: nombreEnMigrup(tomada, doc.version),
        contacto: {
          ...separarNombre(tomada.rep_nombre),
          ...rutParaMigrup(decrypt(tomada.rep_rut_enc)),
          email: tomada.rep_correo,
        },
      };
      if (!datos.contacto.email) throw new Error('el firmante no tiene correo');
    } catch (e) {
      await aTareaManual(id, e.message, { aviso: NADA_SALIO });
      return { ok: false, motivo: e.message };
    }

    // 5 · MiGrup. `saliendo` marca el punto sin retorno: un error después de ahí
    // puede ser un contrato ya firmado, salvo que el cliente diga lo contrario.
    let saliendo = false;
    let sesion = null;
    let resultado = null;
    let error = null;
    try {
      sesion = await (deps.abrirSesion || abrirSesionPorDefecto)();
      await sesion.cliente.entrar({ run: cred.run, clave: cred.clave });
      const { contactoId } = await sesion.cliente.contactoDe(datos.contacto);
      saliendo = true;
      resultado = await sesion.cliente.enviarAFirma({
        pdf: datos.pdf,
        nombre: datos.nombre,
        claveFirma: cred.claveFirma,
        contactoId,
        pagina: datos.firmas.pagina,
        simplePyme: datos.firmas.simplePyme,
        cliente: datos.firmas.cliente,
      });
    } catch (e) {
      error = e;
      // MiGrup a veces responde 500 Y CREA EL DOCUMENTO IGUAL (11-12-2026:
      // OV-2026-2509 quedó «Finalizado» y OV-2026-2555 «Por Firmar Otros», los
      // dos con «MiGrup respondió 500»). Si ya se había apretado enviar, se busca
      // por su nombre —que es único por código y versión— antes de rendirse.
      if (saliendo && sesion?.cliente?.buscarDocumento) {
        try {
          const hallado = await sesion.cliente.buscarDocumento(datos.nombre);
          if (hallado?.id) {
            resultado = { id: hallado.id, pese: String(e.message || '').slice(0, 200) };
            error = null;
          }
        } catch { /* si no se puede buscar, sigue la tarea manual de siempre */ }
      }
    } finally {
      await sesion?.cerrar?.();
    }

    if (error) {
      const motivo = String(error.message || 'error desconocido').slice(0, 400);
      const sinEnviar = !saliendo || error.antesDeEnviar === true;
      if (!sinEnviar) {
        await aTareaManual(id, motivo, { aviso: REVISAR_MIGRUP });
        return { ok: false, motivo, revisar: true };
      }
      const intentos = (Number(tomada.migrup_intentos) || 0) + 1;
      if (intentos >= MAX_INTENTOS) {
        await aTareaManual(id, `${motivo} (después de ${intentos} intentos)`, { aviso: NADA_SALIO });
        return { ok: false, motivo };
      }
      await enTransaccion(async (c) => {
        const x = await actualizar(c, id, { migrup_estado: 'pendiente', migrup_intentos: intentos, migrup_error: motivo });
        await anotar(c, x, `MiGrup no respondió (intento ${intentos} de ${MAX_INTENTOS}): ${motivo}. No se envió nada; se reintenta en el barrido.`);
      });
      return { reintentar: true, motivo };
    }

    // 6a · ¿EXISTE EN MIGRUP? (17-11-2026). El 14-11 MiGrup respondió OK y el
    // documento nunca apareció en la cuenta. Antes quedaba «en firma» sin id, y
    // la fase 2 (que busca por id) no lo miraba nunca más: la venta se quedaba
    // colgada. Ahora, si después de buscarlo no aparece, va a la tarea manual con
    // el aviso de revisar MiGrup ANTES de reenviarlo (Matías pudo haber firmado),
    // y con lo que respondió MiGrup para saber qué pasó.
    if (!resultado?.id) {
      const motivo = `MiGrup respondió OK pero el documento ${datos.nombre} no apareció en la cuenta${resultado?.resumen ? ` (respuesta: ${resultado.resumen})` : ''}`;
      await aTareaManual(id, motivo, { aviso: REVISAR_MIGRUP });
      return { ok: false, motivo, revisar: true };
    }

    // 6 · Salió. Si mientras tanto la solicitud cambió (devolución, firmado subido
    // a mano), el documento existe igual: se guarda su id y se avisa.
    const final = await enTransaccion(async (c) => {
      const { rows: [x] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [id]);
      const sello = { migrup_id: resultado?.id || null, migrup_error: null };
      if (x.estado !== 'aceptada') {
        const y = await actualizar(c, id, { ...sello, migrup_estado: x.migrup_estado === 'enviando' ? 'enviado' : x.migrup_estado, migrup_enviado_at: new Date() });
        await anotar(c, y, `El robot envió el contrato a MiGrup, pero la solicitud pasó a «${x.estado}» mientras tanto: revisar si hay que anularlo.`);
        return { y, cambio: x.estado };
      }
      const y = await transicionar(c, x, 'en_firma', {
        actor: 'Sistema', detalle: `Contrato enviado a firma en MiGrup (automático) · documento ${resultado.id}`,
        campos: { ...sello, migrup_estado: 'enviado', migrup_enviado_at: new Date() },
      });
      if (resultado?.resumen) await anotar(c, y, `Respuesta de MiGrup: ${resultado.resumen}`);
      if (resultado?.pese) await anotar(c, y, `MiGrup respondió con error (${resultado.pese}), pero el documento sí quedó en la cuenta: se siguió normal.`);
      await tareaEsperandoFirma(c, x);
      return { y };
    });
    if (final.cambio) {
      await avisarEquipo(final.y.organizacion_id, {
        titulo: `Oficina virtual ${final.y.codigo}: enviado a MiGrup con la solicitud en «${final.cambio}»`,
        descripcion: 'El documento salió a firma mientras la solicitud cambiaba. Revisa si hay que anularlo en MiGrup.',
        solicitudId: id, prioridad: 'alta',
      });
    }
    return { ok: true, id: resultado?.id || null };
  } catch (e) {
    console.error(`❌ [OV] enviarAFirma(${id}):`, e.message);
    return { ok: false, motivo: e.message };
  } finally {
    if (candadoTomado) candado.soltarCuenta(clave);
  }
}

/** Barrido: lo que quedó colgado se manda a revisar; lo seguro se reintenta. */
export async function barridoFirmas(deps = {}) {
  if (!activo(deps)) return { omitida: true };
  // Colgados en 'enviando' (el servidor se reinició a mitad): no se sabe si salió.
  const { rows: colgados } = await pool.query(
    `SELECT id FROM ov_solicitud WHERE migrup_estado = 'enviando' AND migrup_tomado_at < now() - make_interval(mins => $1)`,
    [MINUTOS_ENVIANDO]);
  for (const { id } of colgados) {
    await aTareaManual(id, 'El envío quedó interrumpido', { aviso: REVISAR_MIGRUP })
      .catch((e) => console.error('❌ [OV] barrido de firmas:', e.message));
  }
  const { rows } = await pool.query(
    `SELECT id FROM ov_solicitud
      WHERE estado = 'aceptada' AND migrup_estado = 'pendiente' AND migrup_tomado_at IS NOT NULL
        AND (origen IS DISTINCT FROM 'equipo' OR pagado_at IS NOT NULL)
      ORDER BY aceptado_at NULLS LAST LIMIT 5`);
  const resultados = [];
  for (const { id } of rows) resultados.push(await enviarAFirma(id, deps));
  return { colgados: colgados.length, intentadas: rows.length, resultados };
}

// ---------------------------------------------------------------------------
// CORREGIR UN CONTRATO ENVIADO (04-12-2026)
// ---------------------------------------------------------------------------
// Antes de reemplazarlo hay que saber que el anterior ya no se puede firmar: si
// no, quedarían dos contratos vivos, los dos con la firma de Matías.
//
// ANULAR SOLO (16-12-2026). «No deberíamos dejar pendiente que se debe
// cancelar manual un contrato desde MiGrup» (Felipe). Antes el sistema solo
// MIRABA y una persona anulaba allá. Ahora, si el anterior sigue por firmar, el
// robot lo anula con la misma llamada del panel de MiGrup y VUELVE A LISTAR
// para comprobar que quedó «Cancelado». Si no lo puede comprobar, no sigue y
// pide hacerlo a mano, como antes. Uno ya firmado por el cliente nunca se toca.
const ANULADOS = [ESTADO_MIGRUP.RECHAZADO, ESTADO_MIGRUP.CANCELADO];
const escaparRegex = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Los documentos de MiGrup que son de este contrato: el de su id, uno «OFV-…»
 * con su número (16-12-2026), el del nombre con el cliente (02 al 04-12) o uno
 * cuyo nombre empieza con el código («OV-2026-0594.pdf», «OV-2026-0594-2.pdf»),
 * nunca otro código más largo («OV-2026-05941.pdf»).
 */
export function documentosDelContrato(s, docs) {
  const conCliente = nombreDocumento(s.codigo, nombreDelClienteFila(s), { persona: s.tipo_cliente === 'persona' });
  const delCodigo = new RegExp(`^${escaparRegex(s.codigo)}(?!\\d)`);
  return docs.filter((d) => (s.migrup_id && d.id === String(s.migrup_id)) || d.nombre === conCliente
    || delCodigo.test(String(d.nombre || '')) || esNombreOfvDe(s.codigo, d.nombre));
}

/**
 * Anula los documentos y los comprueba en una nueva lista. Nunca lanza.
 * @returns {{ anulados: string[], fallidos: { nombre, motivo }[] }}
 */
async function anularYComprobar(cliente, vivos) {
  const fallidos = [];
  const pedidos = [];
  for (const d of vivos) {
    if (typeof cliente.anular !== 'function') { fallidos.push({ nombre: d.nombre || d.id, motivo: 'el robot no sabe anular' }); continue; }
    try { await cliente.anular(d.id); pedidos.push(d); } catch (e) {
      fallidos.push({ nombre: d.nombre || d.id, motivo: String(e.message || e).slice(0, 200) });
    }
  }
  if (!pedidos.length) return { anulados: [], fallidos };
  let despues;
  try { despues = await cliente.documentos(); } catch (e) {
    return { anulados: [], fallidos: [...fallidos, ...pedidos.map((d) => ({ nombre: d.nombre || d.id, motivo: `no se pudo comprobar (${String(e.message || e).slice(0, 120)})` }))] };
  }
  const anulados = [];
  for (const d of pedidos) {
    const ahora = despues.get(d.id);
    // Si ya no está en la lista, tampoco se puede firmar.
    if (!ahora || ANULADOS.includes(ahora.estadoId)) anulados.push(d.nombre || d.id);
    else fallidos.push({ nombre: d.nombre || d.id, motivo: ahora.estadoId === ESTADO_MIGRUP.FINALIZADO ? 'el cliente lo firmó justo ahora' : `sigue «${ahora.estado || 'por firmar'}»` });
  }
  return { anulados, fallidos };
}

/**
 * Lanza si el contrato anterior sigue vivo y no se pudo anular, o si ya se firmó.
 * `anulado`: la persona confirma que lo revisó (solo cuando no hay cómo saberlo).
 * @returns {{ anulados: string[] }} lo que el robot anuló en MiGrup, para el historial.
 */
export async function exigirSinContratoVivo(s, { anulado = false, ...deps } = {}) {
  if (s.migrup_estado === 'enviando') throw new ErrorOv('El contrato se está subiendo a MiGrup en este momento. Espera un par de minutos y vuelve a intentar.', 409);
  // Nunca salió, o fue una simulación: no hay nada que anular.
  if (s.estado === 'aceptada' && s.migrup_estado === 'pendiente') return { anulados: [] };
  if (esPrueba(s) && (!s.migrup_id || /^P-/.test(s.migrup_id))) return { anulados: [] };
  const pedirConfirmacion = (motivo) => {
    if (!anulado) throw new ErrorOv(`${motivo} Entra a MiGrup, anula el contrato ${s.codigo} si está ahí y marca la casilla para continuar.`, 409, { confirmarMigrup: true });
  };
  const cred = (deps.credenciales || credencialesMigrup)();
  if (!cred?.run || !cred?.clave || !(await (deps.puedeUsarCuenta || puedeUsarCuentaDelSistema)(s.organizacion_id))) {
    pedirConfirmacion('No puedo revisar MiGrup desde acá.');
    return { anulados: [] };
  }
  const candado = deps.candado || CANDADO;
  const clave = claveCandado(cred);
  if (candado.cuentaOcupada(clave) || candado.tomarCuenta(clave, `revisar ${s.codigo}`, 'Oficina virtual') === false) {
    throw new ErrorOv('La cuenta de MiGrup está ocupada. Vuelve a intentar en un par de minutos.', 409);
  }
  let sesion = null; let suyos; let r = { anulados: [], fallidos: [] };
  try {
    sesion = await (deps.abrirSesion || abrirSesionPorDefecto)();
    await sesion.cliente.entrar({ run: cred.run, clave: cred.clave });
    suyos = documentosDelContrato(s, [...(await sesion.cliente.documentos()).values()]);
    const vivos = suyos.filter((d) => !ANULADOS.includes(d.estadoId) && d.estadoId !== ESTADO_MIGRUP.FINALIZADO);
    if (vivos.length && !suyos.some((d) => d.estadoId === ESTADO_MIGRUP.FINALIZADO)) r = await anularYComprobar(sesion.cliente, vivos);
  } catch (e) {
    console.error(`❌ [OV] ${s.codigo}: revisar MiGrup antes de corregir:`, e.message);
    throw new ErrorOv('MiGrup no respondió, así que no se cambió nada. Vuelve a intentar en unos minutos.', 503);
  } finally {
    await sesion?.cerrar?.();
    candado.soltarCuenta(clave);
  }
  if (suyos.some((d) => d.estadoId === ESTADO_MIGRUP.FINALIZADO)) {
    throw new ErrorOv('El cliente ya firmó este contrato: no se puede corregir. En unos minutos queda como firmado.', 409);
  }
  if (r.fallidos.length) {
    const f = r.fallidos[0];
    throw new ErrorOv(`El contrato anterior sigue en MiGrup (${f.nombre}) y no pude anularlo solo: ${f.motivo}.${r.anulados.length ? ` Sí anulé ${r.anulados.join(', ')}.` : ''} Anúlalo allá y vuelve a presionar «Guardar y reenviar».`, 409, { anularEnMigrup: true });
  }
  // Encontrado (por su id o por su nombre) y anulado: seguro. Si no apareció
  // nada, pudo subirse a mano con otro nombre: eso solo lo sabe una persona.
  if (!suyos.length) pedirConfirmacion('No encontré el contrato anterior en MiGrup, pero pudo subirse a mano con otro nombre.');
  return { anulados: r.anulados };
}

// ---------------------------------------------------------------------------
// RECHAZO Y DEVOLUCIÓN (16-12-2026): el contrato que quedó por firmar en
// MiGrup se anula solo, después del COMMIT. Si no se puede (cuenta ocupada,
// MiGrup caído, no se comprueba), queda la tarea de anularlo a mano, como
// antes. Nunca lanza: el rechazo ya está hecho.
// ---------------------------------------------------------------------------
export async function anularContratoEnMigrup(id, { motivo = 'contrato cerrado' } = {}, deps = {}) {
  let s = null;
  const aMano = async (por) => {
    try {
      const { crearTarea } = await import('./avisos.js');
      await enTransaccion(async (c) => {
        await crearTarea(c, {
          organizacionId: s.organizacion_id, prioridad: 'alta',
          titulo: `Oficina virtual ${s.codigo}: anular el documento en MiGrup`,
          descripcion: `El contrato quedó ${motivo} con el documento todavía por firmar en MiGrup, y el robot no pudo anularlo (${por}). Anúlalo en MiGrup para que el cliente no lo firme.`,
        });
        await anotar(c, s, `No se pudo anular en MiGrup (${por}): quedó la tarea de hacerlo a mano.`);
      });
    } catch (e) { console.error(`❌ [OV] ${s?.codigo}: tarea de anular en MiGrup:`, e.message); }
    return { ok: false, motivo: por };
  };
  try {
    ({ rows: [s] } = await pool.query('SELECT * FROM ov_solicitud WHERE id = $1', [id]));
    if (!s) return { omitida: true };
    // Solo si pudo llegar a MiGrup: nunca subido (o esperando el pago) no hay nada.
    if (!s.migrup_id && !['enviado', 'enviando', 'error'].includes(s.migrup_estado)) return { omitida: true, motivo: 'nunca se subió a MiGrup' };
    if (simular(s, deps) || /^P-/.test(String(s.migrup_id || ''))) return { omitida: true, motivo: 'solicitud de prueba' };
    const cred = (deps.credenciales || credencialesMigrup)();
    if (!cred?.run || !cred?.clave || !(await (deps.puedeUsarCuenta || puedeUsarCuentaDelSistema)(s.organizacion_id))) return aMano('no hay credenciales de MiGrup para esta organización');
    const candado = deps.candado || CANDADO;
    const clave = claveCandado(cred);
    if (candado.cuentaOcupada(clave) || candado.tomarCuenta(clave, `anular ${s.codigo}`, 'Oficina virtual') === false) return aMano('la cuenta de MiGrup estaba ocupada');
    let sesion = null; let suyos = []; let r = { anulados: [], fallidos: [] };
    try {
      sesion = await (deps.abrirSesion || abrirSesionPorDefecto)();
      await sesion.cliente.entrar({ run: cred.run, clave: cred.clave });
      suyos = documentosDelContrato(s, [...(await sesion.cliente.documentos()).values()]);
      const vivos = suyos.filter((d) => !ANULADOS.includes(d.estadoId) && d.estadoId !== ESTADO_MIGRUP.FINALIZADO);
      if (vivos.length) r = await anularYComprobar(sesion.cliente, vivos);
    } finally {
      await sesion?.cerrar?.();
      candado.soltarCuenta(clave);
    }
    if (r.fallidos.length) return aMano(r.fallidos.map((f) => `${f.nombre}: ${f.motivo}`).join('; '));
    const firmado = suyos.find((d) => d.estadoId === ESTADO_MIGRUP.FINALIZADO);
    await enTransaccion((c) => anotar(c, s, r.anulados.length
      ? `Anulado en MiGrup por el sistema (${motivo}): ${r.anulados.join(', ')}. Queda «Cancelado» allá.`
      : firmado ? `En MiGrup el contrato ya estaba firmado por el cliente (${firmado.nombre || firmado.id}): no se anuló nada.`
        : 'En MiGrup no quedaba nada por firmar de este contrato.'));
    return { ok: true, anulados: r.anulados };
  } catch (e) {
    console.error(`❌ [OV] anularContratoEnMigrup(${id}):`, e.message);
    return s ? aMano(String(e.message || e).slice(0, 200)) : { ok: false, motivo: e.message };
  }
}

// ---------------------------------------------------------------------------
// FASE 2 · cuando firmaron todos (05-11-2026)
// ---------------------------------------------------------------------------
// Antes Matías miraba MiGrup, descargaba el firmado y lo subía al sistema. Ahora
// el barrido lo revisa cada MINUTOS_ENTRE_REVISIONES y, si el documento está
// Finalizado, lo descarga y llama a subirFirmado: el mismo camino que la subida
// a mano (guarda el PDF, «firmada», alta en el CRM y correo final).
//   · Solo mira lo que el robot envió y tiene id de MiGrup (las simuladas P-… no).
//   · Abre MiGrup solo si hay algo que revisar, y con el mismo candado de cuenta.
//   · Rechazado o Cancelado allá: 'error', la tarea se reabre y se avisa. Una
//     prueba que Felipe anuló a mano cae acá, y está bien: no hay nada que entregar.
export const MINUTOS_ENTRE_REVISIONES = 30;
let ultimaRevision = 0;
const SISTEMA_MIGRUP = { usuarioId: null, nombre: 'Sistema (MiGrup)' };

async function fueraDeMiGrup(fila, doc) {
  const motivo = `MiGrup dejó el documento ${doc.estadoId === 1 ? 'RECHAZADO' : 'CANCELADO'}`;
  const s = await enTransaccion(async (c) => {
    const { rows: [x] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [fila.id]);
    if (!x || x.estado !== 'en_firma' || x.migrup_estado !== 'enviado') return null;
    const y = await actualizar(c, x.id, { migrup_estado: 'error', migrup_error: motivo });
    await anotar(c, y, `${motivo}: no hay contrato firmado que entregar.`);
    if (x.tarea_id) {
      await c.query(
        `UPDATE tarea SET estado = 'pendiente', completed_at = NULL, titulo = replace(titulo, $3, $4), descripcion = $2 || descripcion
          WHERE id = $1`,
        [x.tarea_id, `⚠️ ${motivo}. Revisa con el cliente si hay que enviarlo de nuevo o devolver el pago.\n\n`, TITULO_ESPERANDO, TITULO_FUERA]);
    }
    return y;
  });
  if (s) {
    await avisarEquipo(s.organizacion_id, {
      titulo: `Oficina virtual ${s.codigo}: ${motivo.toLowerCase()}`,
      descripcion: 'Revisa con el cliente si hay que enviarlo de nuevo o devolver el pago.', solicitudId: s.id, prioridad: 'alta',
    });
  }
  return s;
}

/** Revisa en MiGrup los contratos en firma. Nunca lanza. */
// ============================================================================
// «REVISAR EN MIGRUP» · 11-12-2026
// ----------------------------------------------------------------------------
// Felipe pidió un botón de volver a enviar. Reenviar a ciegas duplica: MiGrup
// a veces responde 500 y crea el documento igual (OV-2026-2509 y 2555), y un
// segundo envío es otro contrato firmado con el certificado de Matías y otro
// correo al cliente. Por eso el botón PRIMERO busca el contrato en MiGrup por
// su nombre: si está, lo liga al expediente (queda «en firma» y el barrido ve
// cuando el cliente firma); solo si no está, lo vuelve a enviar.
// ============================================================================
export async function revisarEnMigrup(organizacionId, id, usuario, deps = {}) {
  const candado = deps.candado || CANDADO;
  const cred = (deps.credenciales || credencialesMigrup)();
  const clave = claveCandado(cred);
  const actor = usuario?.nombre || 'Equipo';

  const { rows: [s] } = await pool.query(
    'SELECT * FROM ov_solicitud WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid', [id, organizacionId || null]);
  if (!s) throw new ErrorOv('No existe esa solicitud.', 404);
  if (s.estado !== 'aceptada' || s.migrup_estado !== 'error') {
    throw new ErrorOv('Solo se revisa un contrato aceptado cuyo envío a MiGrup falló.', 409);
  }
  if (simular(s, deps)) throw new ErrorOv('Es una solicitud de prueba: no se busca en MiGrup.', 409);
  const { rows: [doc] } = await pool.query(
    `SELECT version FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'aceptado' ORDER BY version DESC LIMIT 1`, [id]);
  if (!doc) throw new ErrorOv('No está el contrato aceptado.', 409);
  if (!cred?.run || !cred?.clave) throw new ErrorOv('Faltan MIGRUP_RUN o MIGRUP_CLAVE en el servidor.', 409);
  const nombre = nombreEnMigrup(s, doc.version);

  // 1 · Buscarlo, con la cuenta tomada para no cruzarse con el robot.
  if (candado.cuentaOcupada(clave) || candado.tomarCuenta(clave, `revisar ${s.codigo}`, 'Oficina virtual') === false) {
    throw new ErrorOv('La cuenta de MiGrup está ocupada en otro envío. Prueba de nuevo en un minuto.', 409);
  }
  let hallado = null;
  let sesion = null;
  try {
    sesion = await (deps.abrirSesion || abrirSesionPorDefecto)();
    await sesion.cliente.entrar({ run: cred.run, clave: cred.clave });
    // Con cualquiera de sus nombres (16-12-2026): uno subido antes como
    // «OV-2026-2837.pdf» y ahora buscado como «OFV-… 2837.pdf» no se duplica.
    // Lo anulado no cuenta; si hay varios vivos, el más nuevo.
    const vivos = documentosDelContrato(s, [...(await sesion.cliente.documentos()).values()])
      .filter((d) => !ANULADOS.includes(d.estadoId))
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
    hallado = vivos[0] || null;
  } catch (e) {
    throw new ErrorOv(`No se pudo buscar en MiGrup: ${String(e.message || e).slice(0, 200)}. No se envió nada.`, 502);
  } finally {
    await sesion?.cerrar?.();
    candado.soltarCuenta(clave);
  }

  // 2 · Está: se liga, sin reenviar.
  if (hallado?.id) {
    await enTransaccion(async (c) => {
      const { rows: [x] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [id]);
      if (x.estado !== 'aceptada' || x.migrup_estado !== 'error') throw new ErrorOv('El expediente cambió mientras se revisaba. Recarga.', 409);
      await transicionar(c, x, 'en_firma', {
        actor, usuarioId: usuario?.usuarioId || null,
        detalle: `Revisado en MiGrup: el contrato SÍ estaba como ${hallado.nombre || nombre} (estado «${hallado.estado || '?'}»). Se ligó sin reenviar · documento ${hallado.id}`,
        campos: { migrup_id: hallado.id, migrup_estado: 'enviado', migrup_enviado_at: new Date(), migrup_error: null },
      });
      await tareaEsperandoFirma(c, x);
    });
    return { encontrado: true, estado: hallado.estado || null, nombre: hallado.nombre || nombre };
  }

  // 3 · No está: recién ahí se vuelve a enviar. Un contrato del equipo sin
  // pagar queda esperando el pago (16-12-2026): sube solo cuando pague.
  const espera = esperaElPago(s);
  await enTransaccion(async (c) => {
    const { rows: [x] } = await c.query(
      `UPDATE ov_solicitud SET migrup_estado = 'pendiente', migrup_error = NULL
        WHERE id = $1 AND estado = 'aceptada' AND migrup_estado = 'error' RETURNING *`, [id]);
    if (!x) throw new ErrorOv('El expediente cambió mientras se revisaba. Recarga.', 409);
    await anotar(c, x, espera
      ? `Revisado en MiGrup: el contrato ${nombre} NO estaba. Sube a MiGrup solo cuando el cliente pague (revisado por ${actor}).`
      : `Revisado en MiGrup: el contrato ${nombre} NO estaba. Se vuelve a enviar (pedido por ${actor}).`);
  });
  if (espera) return { encontrado: false, reenviado: false, esperaPago: true, nombre };
  const r = await enviarAFirma(id, { ...deps, activo: true });
  return { encontrado: false, reenviado: r.ok === true, motivo: r.motivo || null, nombre };
}

export async function barridoFirmados(deps = {}) {
  if (!activo(deps)) return { omitida: true };
  const ahora = (deps.ahora || Date.now)();
  if (!deps.forzar && ahora - ultimaRevision < MINUTOS_ENTRE_REVISIONES * 60_000) return { omitida: true, motivo: 'revisado hace poco' };
  const candado = deps.candado || CANDADO;
  const cred = (deps.credenciales || credencialesMigrup)();
  const clave = claveCandado(cred);
  let candadoTomado = false;
  let sesion = null;
  const resultados = [];
  try {
    const { rows } = await pool.query(
      `SELECT id, codigo, organizacion_id, migrup_id FROM ov_solicitud
        WHERE estado = 'en_firma' AND migrup_estado = 'enviado' AND migrup_id IS NOT NULL AND migrup_id NOT LIKE 'P-%'
        ORDER BY migrup_enviado_at NULLS LAST LIMIT 200`);
    if (!rows.length) return { revisadas: 0, resultados };
    if (!cred?.run || !cred?.clave) return { omitida: true, motivo: 'faltan MIGRUP_RUN o MIGRUP_CLAVE' };
    if (candado.cuentaOcupada(clave) || candado.tomarCuenta(clave, 'revisar firmados', 'Oficina virtual') === false) {
      return { reintentar: true, motivo: 'la cuenta de MiGrup está ocupada' };
    }
    candadoTomado = true;
    ultimaRevision = ahora;
    sesion = await (deps.abrirSesion || abrirSesionPorDefecto)();
    await sesion.cliente.entrar({ run: cred.run, clave: cred.clave });
    const docs = await sesion.cliente.documentos();
    const subir = deps.subirFirmado || (async (...a) => (await import('./admin.js')).subirFirmado(...a));
    for (const fila of rows) {
      const doc = docs.get(String(fila.migrup_id));
      try {
        if (!doc) { resultados.push({ id: fila.id, estado: 'no_encontrado' }); continue; }
        if (doc.estadoId === ESTADO_MIGRUP.FINALIZADO) {
          const pdf = await sesion.cliente.descargar(doc.id);
          await subir(fila.organizacion_id, fila.id, { pdf }, SISTEMA_MIGRUP);
          // Ya firmaron los dos: la tarea «esperando la firma» se cierra sola.
          await pool.query(
            `UPDATE tarea SET estado = 'completada', completed_at = now()
              WHERE id = (SELECT tarea_id FROM ov_solicitud WHERE id = $1) AND estado NOT IN ('completada', 'cancelada')`,
            [fila.id]);
          resultados.push({ id: fila.id, estado: 'firmada' });
        } else if (doc.estadoId === ESTADO_MIGRUP.RECHAZADO || doc.estadoId === ESTADO_MIGRUP.CANCELADO) {
          await fueraDeMiGrup(fila, doc);
          resultados.push({ id: fila.id, estado: doc.estadoId === ESTADO_MIGRUP.RECHAZADO ? 'rechazado' : 'cancelado' });
        } else {
          resultados.push({ id: fila.id, estado: 'en_firma', firmas: doc.firmas, firmantes: doc.firmantes });
        }
      } catch (e) {
        console.error(`❌ [OV] ${fila.codigo}: revisar el firmado en MiGrup:`, e.message);
        resultados.push({ id: fila.id, estado: 'fallo', motivo: e.message });
      }
    }
    return { revisadas: rows.length, resultados };
  } catch (e) {
    console.error('❌ [OV] barrido de firmados:', e.message);
    return { ok: false, motivo: e.message, resultados };
  } finally {
    await sesion?.cerrar?.();
    if (candadoTomado) candado.soltarCuenta(clave);
  }
}
