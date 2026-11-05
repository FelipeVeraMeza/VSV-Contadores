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
// ============================================================================
import { pool } from '../../database/db.js';
import { decrypt } from '../../utils/crypto.js';
import { puedeUsarCuentaDelSistema } from '../../utils/credencialesFacturacion.js';
import { cuentaOcupada, tomarCuenta, soltarCuenta } from '../../utils/candadoSii.js';
import { nombreDocumento, posicionFirmas, rutParaMigrup, separarNombre } from '../../lib/ovFirmasMigrup.js';
import { enTransaccion, actualizar, anotar, transicionar, esPrueba } from './solicitudes.js';
import { avisarEquipo } from './avisos.js';

export const MAX_INTENTOS = 3;
export const MINUTOS_ENVIANDO = 20;
const REPRESENTANTE = 'MATÍAS IGNACIO OLIVOS BUSTAMANTE';

const activo = (deps) => deps.activo ?? process.env.MIGRUP_AUTOMATICO === '1';
const enPrueba = (s, deps) => esPrueba(s) || (deps.modoPrueba ?? process.env.OV_MODO_PRUEBA === '1');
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
      if (enPrueba(x, deps)) {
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
          WHERE id = $1 AND migrup_estado = 'pendiente' AND estado = 'aceptada' RETURNING *`, [id]);
      if (x) await anotar(c, x, 'Enviando el contrato a firma en MiGrup');
      return x || null;
    });
    if (!tomada) return { omitida: true };

    // Segundo candado: justo antes de abrir MiGrup se vuelve a mirar la fila tomada.
    if (enPrueba(tomada, deps)) {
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
        `SELECT contenido FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'aceptado' ORDER BY version DESC LIMIT 1`, [id]);
      if (!doc) throw new Error('no está el contrato aceptado');
      const pdf = Buffer.from(doc.contenido);
      const firmas = posicionFirmas({
        ...(await (deps.leerPdf || leerPdfPorDefecto)(pdf)), representante: REPRESENTANTE, cliente: tomada.rep_nombre,
      });
      datos = {
        pdf,
        firmas,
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
        nombre: nombreDocumento(tomada.codigo),
        claveFirma: cred.claveFirma,
        contactoId,
        pagina: datos.firmas.pagina,
        simplePyme: datos.firmas.simplePyme,
        cliente: datos.firmas.cliente,
      });
    } catch (e) {
      error = e;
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
        actor: 'Sistema', detalle: 'Contrato enviado a firma en MiGrup (automático)',
        campos: { ...sello, migrup_estado: 'enviado', migrup_enviado_at: new Date() },
      });
      if (!resultado?.id) await anotar(c, y, 'MiGrup no devolvió el identificador del documento: búscalo allá si hay que anularlo.');
      await cerrarTarea(c, x.tarea_id);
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
      ORDER BY aceptado_at NULLS LAST LIMIT 5`);
  const resultados = [];
  for (const { id } of rows) resultados.push(await enviarAFirma(id, deps));
  return { colgados: colgados.length, intentadas: rows.length, resultados };
}
