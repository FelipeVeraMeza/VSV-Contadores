// ============================================================================
// SOLICITUDES DE CONTRATO DE TRABAJO · 16-12-2026 (ver src/lib/contratosTrabajo.js)
// ----------------------------------------------------------------------------
// El formulario público, la bandeja de RRHH, el pago contra la cartola y la
// planilla vieja del Google Form. Tabla: rrhh_solicitud_contrato
// (migrations/2026-12-16_solicitud_contrato.sql).
//
// LA CLAVE ÚNICA (Felipe: «el sistema debe validar si la debe modificar o
// dejar tal cual, y si no hay, pedirla»). Vive cifrada en
// empresa_credenciales.clave_unica_*. Con la solicitud:
//   · la empresa no tiene → queda en la ficha («guardada»);
//   · trae la misma       → nada que hacer («igual»);
//   · trae otra           → queda en la solicitud «por confirmar»: el equipo
//                           decide si reemplaza. El formulario es público (con el
//                           RUT, que es público, cualquiera lo abre): nunca pisa
//                           sola una clave que ya teníamos, y nunca la muestra.
//
// EL PAGO: $10.000 + IVA por trabajador. Lo marca pagado un abono de la cartola
// de la oficina que sea de esa empresa (por la glosa: el pagador conocido, su
// RUT o su nombre) y calce peso a peso con N contratos por pagar. Solo si no
// hay duda (un abono, una empresa, y no es lo que debe de su factura mensual);
// si hay duda, queda como sugerencia y lo confirma una persona.
// ============================================================================
import { randomUUID } from 'node:crypto';
import { pool } from '../../database/db.js';
import { decrypt, encrypt, generateHash } from '../../utils/crypto.js';
import { cleanRut, formatRut } from '../../lib/rut.js';
import {
  PRECIO_CONTRATO_NETO, conIva, totalContratos, pesos, validarEmpresa, validarTrabajador, nombreTrabajador,
  leerPlanillaContratos, rutValido,
} from '../../lib/contratosTrabajo.js';

export class ErrorContrato extends Error {
  constructor(message, status = 400, extra = {}) { super(message); this.status = status; Object.assign(this, extra); }
}

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_POR_ENVIO = 20;
const hashRut = (r) => generateHash(cleanRut(String(r || '')));
const nombre = (u) => u?.nombre || 'Equipo';
const cifrar = (t) => {
  if (t === null || t === undefined || t === '') return null;
  const c = encrypt(String(t));
  if (!c) throw new Error('No se pudo cifrar.');
  return c;
};
const leer = (c) => { try { return c ? decrypt(c) || null : null; } catch { return null; } };
// pg entrega las columnas date como medianoche LOCAL: se leen en local, no en UTC.
const dia = (v) => (!v ? null : v instanceof Date
  ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
  : String(v).slice(0, 10));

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

// ---------------------------------------------------------------------------
// LA EMPRESA Y SU CLAVE ÚNICA
// ---------------------------------------------------------------------------
async function empresaPorRut(db, { organizacionId, rut }) {
  const { rows: [e] } = await db.query(
    `SELECT e.id, e.razon_social, e.email_corporativo, e.rut_rep_encrypted,
            NULLIF(ec.clave_unica_password_encrypted, '') AS clave
       FROM empresa e LEFT JOIN empresa_credenciales ec ON ec.empresa_id = e.id
      WHERE e.rut_hash = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid
      ORDER BY e.activo DESC NULLS LAST LIMIT 1`, [hashRut(rut), organizacionId || null]);
  return e || null;
}

/** ¿Ya hay una Clave Única para este RUT? De la ficha o, si no está en el CRM, de una solicitud anterior. */
async function hayClaveUnica(db, { organizacionId, rut, empresa }) {
  if (empresa) return Boolean(empresa.clave);
  const { rows } = await db.query(
    `SELECT 1 FROM rrhh_solicitud_contrato
      WHERE empresa_rut_hash = $1 AND organizacion_id = $2::uuid AND empresa_id IS NULL
        AND clave_unica_encrypted IS NOT NULL AND estado <> 'anulada' LIMIT 1`, [hashRut(rut), organizacionId]);
  return rows.length > 0;
}

/** Escribe la Clave Única en la ficha. `soloSiFalta`: no pisa una que ya estaba. */
async function claveAFicha(db, { empresaId, rutRepresentante, claveCifrada, soloSiFalta }) {
  const rutCifrado = rutRepresentante ? cifrar(cleanRut(rutRepresentante)) : null;
  const { rowCount } = await db.query(
    `INSERT INTO empresa_credenciales (empresa_id, sii_rut_encrypted, sii_email_encrypted, sii_password_encrypted, web_password_encrypted,
                                       clave_unica_rut_encrypted, clave_unica_password_encrypted, clave_unica_at)
     SELECT e.id, COALESCE(e.rut_encrypted, ''), '', '', '', $2, $3, now() FROM empresa e WHERE e.id = $1
     ON CONFLICT (empresa_id) DO UPDATE SET
        clave_unica_rut_encrypted = COALESCE($2, empresa_credenciales.clave_unica_rut_encrypted),
        clave_unica_password_encrypted = $3, clave_unica_at = now(), updated_at = now()
      WHERE NOT $4::boolean OR NULLIF(empresa_credenciales.clave_unica_password_encrypted, '') IS NULL`,
    [empresaId, rutCifrado, claveCifrada, soloSiFalta === true]);
  return rowCount > 0;
}

/** Para el formulario público: solo lo justo. Nunca la clave ni los trabajadores. */
export async function empresaParaFormulario({ organizacionId, rut }) {
  if (!rutValido(rut)) throw new ErrorContrato('El RUT de la empresa no es válido.');
  const e = await empresaPorRut(pool, { organizacionId, rut });
  return {
    conocida: Boolean(e),
    razonSocial: e?.razon_social || null,
    claveUnica: (await hayClaveUnica(pool, { organizacionId, rut, empresa: e })) ? 'tenemos' : 'falta',
  };
}

// ---------------------------------------------------------------------------
// EL ENVÍO DEL FORMULARIO
// ---------------------------------------------------------------------------
export async function crearSolicitudes({ organizacionId, empresa = {}, trabajadores = [], ip = null, hoy }) {
  if (!organizacionId) throw new ErrorContrato('El formulario no está disponible.', 503);
  if (!Array.isArray(trabajadores) || !trabajadores.length) throw new ErrorContrato('Agrega al menos un trabajador.');
  if (trabajadores.length > MAX_POR_ENVIO) throw new ErrorContrato(`Son muchos trabajadores en un envío: máximo ${MAX_POR_ENVIO}.`);
  if (!rutValido(empresa.rut)) throw new ErrorContrato('Revisa los datos.', 400, { errores: { empresa: { rut: 'El RUT de la empresa no es válido.' }, trabajadores: [] } });

  const e = await empresaPorRut(pool, { organizacionId, rut: empresa.rut });
  const tenemos = await hayClaveUnica(pool, { organizacionId, rut: empresa.rut, empresa: e });
  const ve = validarEmpresa(empresa, { conocida: Boolean(e), claveUnica: tenemos ? 'tenemos' : 'falta' });
  const vt = trabajadores.map((t) => validarTrabajador(t, hoy ? { hoy } : {}));
  const errores = { empresa: ve.errores, trabajadores: vt.map((v) => v.errores) };
  // El mismo RUT dos veces en un envío.
  const vistos = new Map();
  vt.forEach((v, i) => {
    if (!rutValido(v.datos.rut)) return;
    if (vistos.has(v.datos.rut)) errores.trabajadores[i] = { ...errores.trabajadores[i], rut: `Este RUT ya está en el trabajador ${vistos.get(v.datos.rut) + 1}.` };
    else vistos.set(v.datos.rut, i);
  });
  if (!ve.ok || errores.trabajadores.some((x) => Object.keys(x).length)) throw new ErrorContrato('Revisa los datos marcados.', 400, { errores });

  const d = ve.datos;
  return enTransaccion(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`contrato:${hashRut(d.rut)}`]);
    // La Clave Única.
    let estadoClave = 'no_vino';
    let claveCifrada = null;
    if (d.claveUnica) {
      const guardada = e ? leer(e.clave) : null;
      if (e && !guardada) {
        await claveAFicha(c, { empresaId: e.id, rutRepresentante: d.rutRepresentante, claveCifrada: cifrar(d.claveUnica), soloSiFalta: true });
        estadoClave = 'guardada';
      } else if (e && guardada === d.claveUnica) estadoClave = 'igual';
      else { estadoClave = 'por_confirmar'; claveCifrada = cifrar(d.claveUnica); }
    }
    // El representante legal, si la ficha no lo tenía.
    if (e && !e.rut_rep_encrypted && d.rutRepresentante) {
      await c.query(`UPDATE empresa SET rut_rep_encrypted = $2, rut_rep_hash = $3 WHERE id = $1 AND rut_rep_encrypted IS NULL`,
        [e.id, cifrar(d.rutRepresentante), hashRut(d.rutRepresentante)]);
    }
    const envioId = randomUUID();
    const ids = [];
    for (const [i, v] of vt.entries()) {
      const t = v.datos;
      // ¿Ya lo pidieron hace poco? No frena (puede ser un contrato nuevo), pero se avisa.
      const { rows: [antes] } = await c.query(
        `SELECT to_char(enviado_at AT TIME ZONE 'America/Santiago', 'DD-MM-YYYY') AS cuando FROM rrhh_solicitud_contrato
          WHERE organizacion_id = $1::uuid AND empresa_rut_hash = $2 AND trabajador_rut_hash = $3 AND estado <> 'anulada'
            AND enviado_at > now() - interval '60 days' ORDER BY enviado_at DESC LIMIT 1`,
        [organizacionId, hashRut(d.rut), hashRut(t.rut)]);
      const avisos = [...v.avisos, ...(antes ? [`Ya se había pedido un contrato para este trabajador el ${antes.cuando}.`] : [])];
      const { rows: [r] } = await c.query(
        `INSERT INTO rrhh_solicitud_contrato
           (organizacion_id, empresa_id, empresa_rut_encrypted, empresa_rut_hash, empresa_razon_social, contacto_nombre,
            contacto_correo, contacto_telefono, rut_representante_encrypted, clave_unica_encrypted, clave_unica_estado,
            trabajador_nombre, trabajador_rut_encrypted, trabajador_rut_hash, datos, avisos, envio_id, origen, ip,
            enviado_at, precio_neto)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16::jsonb, $17, 'formulario', $18, now(), $19)
         RETURNING id`,
        [organizacionId, e?.id || null, cifrar(d.rut), hashRut(d.rut), e?.razon_social || d.razonSocial, d.contacto,
          d.correo, d.telefono || null, cifrar(d.rutRepresentante),
          i === 0 ? claveCifrada : null, i === 0 ? estadoClave : 'no_vino',
          nombreTrabajador(t), cifrar(t.rut), hashRut(t.rut), JSON.stringify({ ...t, rut: undefined }), JSON.stringify(avisos), envioId,
          ip ? String(ip).slice(0, 64) : null, PRECIO_CONTRATO_NETO]);
      ids.push(r.id);
    }
    return {
      envioId, ids, cantidad: ids.length, total: totalContratos(ids.length),
      empresaConocida: Boolean(e), razonSocial: e?.razon_social || d.razonSocial, claveUnica: estadoClave,
    };
  });
}

// ---------------------------------------------------------------------------
// LA BANDEJA
// ---------------------------------------------------------------------------
const FILTROS = {
  abiertas: `s.estado = 'recibida'`,
  por_pagar: `s.pagado_at IS NULL AND s.estado <> 'anulada'`,
  realizadas: `s.estado = 'realizada'`,
  nuevas: `s.empresa_id IS NULL AND s.estado <> 'anulada'`,
  clave: `s.clave_unica_estado = 'por_confirmar' AND s.estado <> 'anulada'`,
  anuladas: `s.estado = 'anulada'`,
  todas: 'true',
};

const fila = (r) => ({
  id: r.id, envioId: r.envio_id, origen: r.origen, empresaId: r.empresa_id,
  empresa: r.razon_crm || r.empresa_razon_social || '(sin razón social)', empresaNueva: !r.empresa_id,
  trabajador: r.trabajador_nombre, cargo: r.datos?.cargo || null, tipoContrato: r.datos?.tipoContrato || null,
  fechaInicio: r.datos?.fechaInicio || null, enviadoAt: r.enviado_at, estado: r.estado, realizadaAt: r.realizada_at,
  pagado: Boolean(r.pagado_at), pagadoAt: dia(r.pagado_at), medioPago: r.medio_pago, pagoVia: r.pago_via,
  total: conIva(r.precio_neto), claveUnica: r.clave_unica_estado, trabajadorId: r.trabajador_id,
  avisos: Array.isArray(r.avisos) ? r.avisos : [],
});

export async function listarSolicitudes({ organizacionId, filtro = 'abiertas', q = '', empresaId = null }) {
  const cond = ['s.organizacion_id = $1::uuid', FILTROS[filtro] || FILTROS.abiertas];
  const args = [organizacionId];
  if (empresaId && ES_UUID.test(empresaId)) { args.push(empresaId); cond.push(`s.empresa_id = $${args.length}`); }
  const busca = String(q || '').trim().slice(0, 80);
  if (busca) {
    args.push(`%${busca}%`);
    const n = args.length;
    const extra = rutValido(busca) ? (args.push(hashRut(busca)), ` OR s.trabajador_rut_hash = $${args.length} OR s.empresa_rut_hash = $${args.length}`) : '';
    cond.push(`(s.trabajador_nombre ILIKE $${n} OR s.empresa_razon_social ILIKE $${n} OR e.razon_social ILIKE $${n}${extra})`);
  }
  const { rows } = await pool.query(
    `SELECT s.*, e.razon_social AS razon_crm
       FROM rrhh_solicitud_contrato s LEFT JOIN empresa e ON e.id = s.empresa_id
      WHERE ${cond.join(' AND ')}
      ORDER BY s.enviado_at DESC NULLS LAST, s.created_at DESC LIMIT 500`, args);
  const { rows: [r] } = await pool.query(
    `SELECT count(*) FILTER (WHERE estado = 'recibida')::int AS abiertas,
            count(*) FILTER (WHERE pagado_at IS NULL AND estado <> 'anulada')::int AS por_pagar,
            count(*) FILTER (WHERE empresa_id IS NULL AND estado <> 'anulada')::int AS nuevas,
            count(*) FILTER (WHERE clave_unica_estado = 'por_confirmar' AND estado <> 'anulada')::int AS clave,
            COALESCE(sum(precio_neto) FILTER (WHERE pagado_at IS NULL AND estado <> 'anulada'), 0)::int AS neto_por_pagar
       FROM rrhh_solicitud_contrato WHERE organizacion_id = $1::uuid`, [organizacionId]);
  return {
    solicitudes: rows.map(fila),
    resumen: { abiertas: r.abiertas, porPagar: r.por_pagar, nuevas: r.nuevas, clave: r.clave, montoPorPagar: conIva(r.neto_por_pagar) },
  };
}

async function solicitud(db, { organizacionId, id, bloquear = false }) {
  if (!ES_UUID.test(String(id || ''))) throw new ErrorContrato('Esa solicitud no existe.', 404);
  const { rows: [s] } = await db.query(
    `SELECT * FROM rrhh_solicitud_contrato WHERE id = $1 AND organizacion_id = $2::uuid ${bloquear ? 'FOR UPDATE' : ''}`, [id, organizacionId]);
  if (!s) throw new ErrorContrato('Esa solicitud no existe.', 404);
  return s;
}

export async function detalleSolicitud({ organizacionId, id }) {
  const s = await solicitud(pool, { organizacionId, id });
  const [{ rows: [e] }, { rows: mismas }, { rows: [m] }] = await Promise.all([
    pool.query(
      `SELECT e.razon_social, NULLIF(ec.clave_unica_password_encrypted, '') IS NOT NULL AS tiene_clave,
              to_char(ec.clave_unica_at AT TIME ZONE 'America/Santiago', 'DD-MM-YYYY') AS clave_desde
         FROM empresa e LEFT JOIN empresa_credenciales ec ON ec.empresa_id = e.id WHERE e.id = $1`, [s.empresa_id]),
    pool.query(
      `SELECT id, trabajador_nombre, estado, pagado_at FROM rrhh_solicitud_contrato
        WHERE envio_id = $1 AND id <> $2 ORDER BY created_at`, [s.envio_id, s.id]),
    s.movimiento_id
      ? pool.query(`SELECT to_char(fecha, 'DD-MM-YYYY') AS fecha, descripcion, abono::float8 AS abono FROM movimientos_bancarios WHERE id = $1`, [s.movimiento_id])
      : Promise.resolve({ rows: [] }),
  ]);
  return {
    ...fila({ ...s, razon_crm: e?.razon_social }),
    empresaRut: leer(s.empresa_rut_encrypted) ? formatRut(leer(s.empresa_rut_encrypted)) : null,
    razonSocialEscrita: s.empresa_razon_social,
    contacto: { nombre: s.contacto_nombre, correo: s.contacto_correo, telefono: s.contacto_telefono },
    rutRepresentante: leer(s.rut_representante_encrypted) ? formatRut(leer(s.rut_representante_encrypted)) : null,
    trabajadorRut: leer(s.trabajador_rut_encrypted) ? formatRut(leer(s.trabajador_rut_encrypted)) : null,
    datos: { ...s.datos, rut: leer(s.trabajador_rut_encrypted) || s.datos?.rut || '' },
    original: s.original || null,
    claveFicha: s.empresa_id ? { tiene: Boolean(e?.tiene_clave), desde: e?.clave_desde || null } : null,
    claveEnSolicitud: Boolean(s.clave_unica_encrypted),
    anuladaMotivo: s.anulada_motivo, realizadaPor: s.realizada_por,
    precioNeto: s.precio_neto,
    pago: s.pagado_at ? { fecha: dia(s.pagado_at), medio: s.medio_pago, via: s.pago_via, nota: s.pago_nota, por: s.pago_por, movimiento: m || null } : null,
    mismoEnvio: mismas.map((x) => ({ id: x.id, trabajador: x.trabajador_nombre, estado: x.estado, pagado: Boolean(x.pagado_at) })),
  };
}

export async function cambiarEstado({ organizacionId, id, estado, motivo = '', usuario }) {
  if (!['recibida', 'realizada', 'anulada'].includes(estado)) throw new ErrorContrato('Estado desconocido.');
  const m = String(motivo || '').trim().slice(0, 300);
  if (estado === 'anulada' && m.length < 3) throw new ErrorContrato('Escribe por qué se anula.');
  return enTransaccion(async (c) => {
    const s = await solicitud(c, { organizacionId, id, bloquear: true });
    if (estado === 'anulada' && s.pagado_at) throw new ErrorContrato('Ya está pagada: deshaz el pago antes de anularla.', 409);
    // $2::text en todos lados: usado como columna y en el CASE, Postgres no sabe su tipo.
    await c.query(
      `UPDATE rrhh_solicitud_contrato SET estado = $2::text,
              realizada_at = CASE WHEN $2::text = 'realizada' THEN now() ELSE NULL END,
              realizada_por = CASE WHEN $2::text = 'realizada' THEN $3::text ELSE NULL END,
              anulada_motivo = CASE WHEN $2::text = 'anulada' THEN $4::text ELSE NULL END, updated_at = now()
        WHERE id = $1`, [s.id, estado, nombre(usuario), m || null]);
    return { id: s.id, estado, antes: s.estado, trabajador: s.trabajador_nombre };
  });
}

// ---------------------------------------------------------------------------
// LA CLAVE ÚNICA EN LA BANDEJA
// ---------------------------------------------------------------------------
/** La clave de la ficha y, si la solicitud trae otra, la propuesta. Quien llama deja constancia en la bitácora. */
export async function verClaveUnica({ organizacionId, id }) {
  const s = await solicitud(pool, { organizacionId, id });
  let ficha = null;
  if (s.empresa_id) {
    const { rows: [ec] } = await pool.query(
      `SELECT clave_unica_rut_encrypted, clave_unica_password_encrypted FROM empresa_credenciales WHERE empresa_id = $1`, [s.empresa_id]);
    const clave = leer(ec?.clave_unica_password_encrypted);
    if (clave) ficha = { rut: leer(ec.clave_unica_rut_encrypted) ? formatRut(leer(ec.clave_unica_rut_encrypted)) : null, clave };
  }
  const propuesta = leer(s.clave_unica_encrypted);
  if (!ficha && !propuesta) throw new ErrorContrato('No hay Clave Única guardada para esta empresa.', 404);
  return {
    empresaId: s.empresa_id, ficha,
    propuesta: propuesta ? { rut: leer(s.rut_representante_encrypted) ? formatRut(leer(s.rut_representante_encrypted)) : null, clave: propuesta } : null,
  };
}

/** La clave que trajo la solicitud: «usar» (pasa a la ficha) o «descartar». */
export async function resolverClaveUnica({ organizacionId, id, accion }) {
  if (!['usar', 'descartar'].includes(accion)) throw new ErrorContrato('Acción desconocida.');
  return enTransaccion(async (c) => {
    const s = await solicitud(c, { organizacionId, id, bloquear: true });
    if (s.clave_unica_estado !== 'por_confirmar' || !s.clave_unica_encrypted) throw new ErrorContrato('Esta solicitud no tiene una Clave Única por confirmar.', 409);
    if (accion === 'descartar') {
      await c.query(`UPDATE rrhh_solicitud_contrato SET clave_unica_encrypted = NULL, clave_unica_estado = 'descartada', updated_at = now() WHERE id = $1`, [s.id]);
      return { estado: 'descartada' };
    }
    if (!s.empresa_id) throw new ErrorContrato('Primero da de alta la empresa en el CRM: la clave se guarda en su ficha.', 409);
    const { rows: [antes] } = await c.query(
      `SELECT NULLIF(clave_unica_password_encrypted, '') IS NOT NULL AS habia FROM empresa_credenciales WHERE empresa_id = $1`, [s.empresa_id]);
    await claveAFicha(c, { empresaId: s.empresa_id, rutRepresentante: leer(s.rut_representante_encrypted), claveCifrada: s.clave_unica_encrypted, soloSiFalta: false });
    const estado = antes?.habia ? 'reemplazada' : 'guardada';
    await c.query(`UPDATE rrhh_solicitud_contrato SET clave_unica_encrypted = NULL, clave_unica_estado = $2, updated_at = now() WHERE id = $1`, [s.id, estado]);
    return { estado };
  });
}

// ---------------------------------------------------------------------------
// DAR DE ALTA EN EL CRM (la empresa que pidió y no estaba)
// ---------------------------------------------------------------------------
export async function darDeAltaEmpresa({ organizacionId, id }) {
  return enTransaccion(async (c) => {
    const s = await solicitud(c, { organizacionId, id, bloquear: true });
    if (s.empresa_id) throw new ErrorContrato('Esta empresa ya está en el CRM.', 409);
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`contrato:${s.empresa_rut_hash}`]);
    const rut = leer(s.empresa_rut_encrypted);
    if (!rutValido(rut)) throw new ErrorContrato('El RUT de esta empresa no es válido: corrígelo en el CRM y vuelve a intentar.', 409);
    const { rows: [existe] } = await c.query(
      `SELECT id, razon_social FROM empresa WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid LIMIT 1`,
      [s.empresa_rut_hash, organizacionId]);
    let empresaId = existe?.id;
    if (!empresaId) {
      const rep = leer(s.rut_representante_encrypted);
      const { rows: [nueva] } = await c.query(
        `INSERT INTO empresa (razon_social, rut_encrypted, rut_hash, giro, email_corporativo, telefono_corporativo, nombre_rep,
                              rut_rep_encrypted, rut_rep_hash, organizacion_id, activo, en_cartera, es_nuevo)
         VALUES ($1, $2, $3, 'Por definir', $4, $5, $6, $7, $8, $9::uuid, true, true, true) RETURNING id`,
        [s.empresa_razon_social || '(sin razón social)', cifrar(cleanRut(rut)), s.empresa_rut_hash, s.contacto_correo,
          s.contacto_telefono, null, rep ? cifrar(cleanRut(rep)) : null, rep ? hashRut(rep) : null, organizacionId]);
      empresaId = nueva.id;
    }
    const { rows: movidas } = await c.query(
      `UPDATE rrhh_solicitud_contrato SET empresa_id = $1, updated_at = now()
        WHERE empresa_rut_hash = $2 AND organizacion_id = $3::uuid AND empresa_id IS NULL RETURNING id`,
      [empresaId, s.empresa_rut_hash, organizacionId]);
    // La Clave Única más reciente que mandó pasa a la ficha (si la ficha no tenía).
    const { rows: [conClave] } = await c.query(
      `SELECT id, clave_unica_encrypted, rut_representante_encrypted FROM rrhh_solicitud_contrato
        WHERE empresa_id = $1 AND clave_unica_estado = 'por_confirmar' AND clave_unica_encrypted IS NOT NULL
        ORDER BY enviado_at DESC NULLS LAST LIMIT 1`, [empresaId]);
    let clave = null;
    if (conClave) {
      const puesta = await claveAFicha(c, { empresaId, rutRepresentante: leer(conClave.rut_representante_encrypted), claveCifrada: conClave.clave_unica_encrypted, soloSiFalta: true });
      if (puesta) {
        await c.query(`UPDATE rrhh_solicitud_contrato SET clave_unica_encrypted = NULL, clave_unica_estado = 'guardada' WHERE id = $1`, [conClave.id]);
        clave = 'guardada';
      }
    }
    return { empresaId, yaExistia: Boolean(existe), razonSocial: existe?.razon_social || s.empresa_razon_social, solicitudes: movidas.length, clave };
  });
}

/** La ficha de RRHH creada desde la solicitud. */
export async function vincularTrabajador({ organizacionId, id, trabajadorId }) {
  if (!ES_UUID.test(String(trabajadorId || ''))) throw new ErrorContrato('Ese trabajador no existe.', 404);
  const s = await solicitud(pool, { organizacionId, id });
  const { rows: [t] } = await pool.query(
    `SELECT id FROM rem_trabajador WHERE id = $1 AND empresa_id IS NOT DISTINCT FROM $2::uuid AND organizacion_id = $3::uuid`,
    [trabajadorId, s.empresa_id, organizacionId]);
  if (!t) throw new ErrorContrato('Ese trabajador no es de esta empresa.', 409);
  await pool.query(`UPDATE rrhh_solicitud_contrato SET trabajador_id = $2, updated_at = now() WHERE id = $1`, [s.id, t.id]);
  return { trabajadorId: t.id };
}

// ---------------------------------------------------------------------------
// EL PAGO CONTRA LA CARTOLA
// ---------------------------------------------------------------------------
async function propiaDe(organizacionId, deps = {}) {
  const f = deps.empresaPropia || (await import('../flow/pagosFlow.js')).empresaPropia;
  return f(organizacionId);
}

/** Lo que falta pagar, por empresa del CRM: los más antiguos primero. */
async function porPagarPorEmpresa(db, organizacionId, empresaId = null) {
  const { rows } = await db.query(
    `SELECT s.id, s.empresa_id, s.trabajador_nombre, s.precio_neto, s.enviado_at, e.razon_social
       FROM rrhh_solicitud_contrato s JOIN empresa e ON e.id = s.empresa_id
      WHERE s.organizacion_id = $1::uuid AND s.pagado_at IS NULL AND s.estado <> 'anulada'
        AND ($2::uuid IS NULL OR s.empresa_id = $2::uuid)
      ORDER BY s.enviado_at ASC NULLS LAST, s.created_at ASC`, [organizacionId, empresaId]);
  const grupos = new Map();
  for (const r of rows) {
    const g = grupos.get(r.empresa_id) || { empresaId: r.empresa_id, razonSocial: r.razon_social, solicitudes: [] };
    g.solicitudes.push({ id: r.id, trabajador: r.trabajador_nombre, total: conIva(r.precio_neto), enviadoAt: r.enviado_at });
    grupos.set(r.empresa_id, g);
  }
  return grupos;
}

/** Cuántos contratos paga este abono, pagando los más antiguos primero. null si no calza. */
const cuantosPaga = (abono, solicitudes) => {
  let suma = 0;
  for (let k = 0; k < solicitudes.length; k++) {
    suma += solicitudes[k].total;
    if (Math.round(abono) === suma) return k + 1;
    if (suma > abono) return null;
  }
  return null;
};

async function identificador(organizacionId, deps) {
  const { glosaNombraA } = await import('../../lib/rentaServicio.js');
  let datos = null;
  try {
    datos = await (deps.datosDePagadores || (await import('../bancos/pagadores.js')).datosDePagadores)(organizacionId);
  } catch { datos = null; }
  const { identificarPagador } = await import('../../lib/pagadores.js');
  // Primero lo que el sistema ya sabe del pagador (aprendido, RUT, nombre). Si
  // dice que es OTRA empresa, manda eso aunque la glosa se parezca a esta.
  return (glosa, empresaId, razonSocial) => {
    const r = datos ? identificarPagador(glosa, datos) : { empresaIds: [] };
    if (r.empresaIds.length) {
      if (!r.empresaIds.includes(empresaId)) return null;
      return r.empresaIds.length === 1 ? r.via : `${r.via}_varias`;
    }
    return glosaNombraA(glosa, razonSocial) ? 'glosa' : null;
  };
}

async function abonosPendientes(db, propiaId, desde) {
  const { rows } = await db.query(
    `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, documento, abono::float8 AS abono
       FROM movimientos_bancarios
      WHERE empresa_id = $1 AND estado = 'PENDIENTE' AND abono >= 1000 AND fecha >= $2::date
      ORDER BY fecha DESC LIMIT 1000`, [propiaId, desde]);
  return rows;
}

/** Abonos de la cartola que pueden ser el pago de los contratos de esta empresa. */
export async function sugerenciasDePago({ organizacionId, empresaId }, deps = {}) {
  if (!ES_UUID.test(String(empresaId || ''))) return { abonos: [], porPagar: [] };
  const propia = await propiaDe(organizacionId, deps);
  if (!propia) return { sinCartola: true, abonos: [], porPagar: [] };
  const grupos = await porPagarPorEmpresa(pool, organizacionId, empresaId);
  const g = grupos.get(empresaId);
  if (!g) return { abonos: [], porPagar: [] };
  const quien = await identificador(organizacionId, deps);
  const desde = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
  const abonos = (await abonosPendientes(pool, propia.id, desde)).map((m) => ({
    ...m, paga: cuantosPaga(m.abono, g.solicitudes), deQuien: quien(m.descripcion, empresaId, g.razonSocial),
  })).filter((m) => m.paga || m.deQuien)
    .sort((a, b) => (Boolean(b.paga) - Boolean(a.paga)) || (Boolean(b.deQuien) - Boolean(a.deQuien)) || b.fecha.localeCompare(a.fecha))
    .slice(0, 15);
  return { abonos, porPagar: g.solicitudes, total: g.solicitudes.reduce((s, x) => s + x.total, 0) };
}

/**
 * Registrar el pago de una o más solicitudes de la misma empresa.
 *   · con `movimientoId`: el abono de la cartola. Tiene que calzar peso a peso
 *     y queda CONCILIADO en Bancos (con la nota de qué pagó).
 *   · con medio 'otro': efectivo, Flow, etc. Pide nota.
 */
export async function registrarPago({ organizacionId, ids = [], movimientoId = null, medio = 'transferencia', nota = '', fecha = null, usuario, via = 'manual' }, deps = {}) {
  const lista = [...new Set((ids || []).filter((x) => ES_UUID.test(String(x))))];
  if (!lista.length) throw new ErrorContrato('Elige qué contratos paga.');
  if (!['transferencia', 'otro'].includes(medio)) throw new ErrorContrato('Medio de pago desconocido.');
  const texto = String(nota || '').trim().slice(0, 300);
  if (medio === 'otro' && texto.length < 3) throw new ErrorContrato('Cuenta en la nota cómo pagó (efectivo, Flow…).');
  if (medio === 'transferencia' && !ES_UUID.test(String(movimientoId || ''))) throw new ErrorContrato('Elige el abono de la cartola.');
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' });

  return enTransaccion(async (c) => {
    const { rows: sols } = await c.query(
      `SELECT s.id, s.empresa_id, s.pagado_at, s.estado, s.precio_neto, s.trabajador_nombre, e.razon_social
         FROM rrhh_solicitud_contrato s LEFT JOIN empresa e ON e.id = s.empresa_id
        WHERE s.id = ANY($1::uuid[]) AND s.organizacion_id = $2::uuid FOR UPDATE OF s`, [lista, organizacionId]);
    if (sols.length !== lista.length) throw new ErrorContrato('Una de las solicitudes no existe.', 404);
    if (sols.some((s) => s.pagado_at)) throw new ErrorContrato('Una de las solicitudes ya está pagada.', 409);
    if (sols.some((s) => s.estado === 'anulada')) throw new ErrorContrato('Una de las solicitudes está anulada.', 409);
    if (sols.some((s) => !s.empresa_id)) throw new ErrorContrato('Primero da de alta la empresa en el CRM.', 409);
    if (new Set(sols.map((s) => s.empresa_id)).size > 1) throw new ErrorContrato('Un pago es de una sola empresa.', 409);
    const total = sols.reduce((s, x) => s + conIva(x.precio_neto), 0);
    const empresa = sols[0].razon_social;
    let pagadoAt = fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha) && fecha <= hoy ? fecha : hoy;
    let mov = null;
    if (medio === 'transferencia') {
      const propia = await propiaDe(organizacionId, deps);
      ({ rows: [mov] } = await c.query(
        `SELECT id, estado, abono::float8 AS abono, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, cuenta_id
           FROM movimientos_bancarios WHERE id = $1 AND empresa_id = $2 FOR UPDATE`, [movimientoId, propia?.id || null]));
      if (!mov) throw new ErrorContrato('Ese abono no está en la cartola de la oficina.', 404);
      if (mov.estado !== 'PENDIENTE') throw new ErrorContrato('Ese abono ya está conciliado o ignorado en Bancos.', 409);
      if (Math.round(mov.abono) !== total) {
        throw new ErrorContrato(`El abono es de ${pesos(mov.abono)} y ${sols.length} contrato(s) son ${pesos(total)}: no calzan.`, 409);
      }
      const { exigirMesAbierto } = await import('../bancos/comun.js');
      await exigirMesAbierto(c, mov.cuenta_id, mov.fecha);
      pagadoAt = mov.fecha;
      const notaMov = `Contratos de trabajo de ${empresa}: ${sols.map((s) => s.trabajador_nombre).join(', ')} (${sols.length} × ${pesos(conIva(sols[0].precio_neto))}).`.slice(0, 900);
      await c.query(
        `UPDATE movimientos_bancarios SET estado = 'CONCILIADO', conciliado_at = now(), conciliado_por = $2::uuid,
                conciliado_nombre = $3, nota_conciliacion = $4 WHERE id = $1`,
        [mov.id, ES_UUID.test(String(usuario?.usuarioId || '')) ? usuario.usuarioId : null, via === 'automatico' ? 'Automático (contratos)' : nombre(usuario), notaMov]);
    }
    await c.query(
      `UPDATE rrhh_solicitud_contrato SET pagado_at = $2::date, medio_pago = $3, movimiento_id = $4, pago_via = $5,
              pago_nota = $6, pago_por = $7, updated_at = now()
        WHERE id = ANY($1::uuid[])`,
      [lista, pagadoAt, medio, mov?.id || null, via, texto || null, via === 'automatico' ? 'Automático' : nombre(usuario)]);
    return { pagadas: lista.length, total, empresa, movimientoId: mov?.id || null, fecha: pagadoAt };
  });
}

/** Deshacer un pago: todas las solicitudes de ese abono vuelven a «por pagar» y el abono a PENDIENTE. */
export async function deshacerPago({ organizacionId, id }) {
  return enTransaccion(async (c) => {
    const s = await solicitud(c, { organizacionId, id, bloquear: true });
    if (!s.pagado_at) throw new ErrorContrato('Esa solicitud no está pagada.', 409);
    const { rows } = await c.query(
      `UPDATE rrhh_solicitud_contrato SET pagado_at = NULL, medio_pago = NULL, movimiento_id = NULL, pago_via = NULL,
              pago_nota = NULL, pago_por = NULL, updated_at = now()
        WHERE organizacion_id = $1::uuid AND (id = $2 OR ($3::uuid IS NOT NULL AND movimiento_id = $3::uuid)) RETURNING id`,
      [organizacionId, s.id, s.movimiento_id]);
    if (s.movimiento_id) {
      const { rows: [m] } = await c.query(`SELECT cuenta_id, to_char(fecha, 'YYYY-MM-DD') AS fecha FROM movimientos_bancarios WHERE id = $1`, [s.movimiento_id]);
      if (m) {
        const { exigirMesAbierto } = await import('../bancos/comun.js');
        await exigirMesAbierto(c, m.cuenta_id, m.fecha);
      }
      await c.query(
        `UPDATE movimientos_bancarios SET estado = 'PENDIENTE', conciliado_at = NULL, conciliado_por = NULL,
                conciliado_nombre = NULL, nota_conciliacion = NULL
          WHERE id = $1 AND nota_conciliacion LIKE 'Contratos de trabajo%'`, [s.movimiento_id]);
    }
    return { deshechas: rows.length };
  });
}

/**
 * LO AUTOMÁTICO: recorre los abonos pendientes y marca pagado solo cuando no
 * hay duda. Devuelve lo que pagó y lo que dejó como sugerencia.
 */
export async function conciliarAutomatico({ organizacionId }, deps = {}) {
  const propia = await propiaDe(organizacionId, deps);
  if (!propia) return { pagadas: [], dudosas: 0, sinCartola: true };
  const grupos = await porPagarPorEmpresa(pool, organizacionId);
  if (!grupos.size) return { pagadas: [], dudosas: 0 };
  const masAntigua = [...grupos.values()].flatMap((g) => g.solicitudes).reduce((m, s) => (s.enviadoAt && (!m || s.enviadoAt < m) ? s.enviadoAt : m), null);
  const desde = new Date(Math.max(Date.now() - 120 * 864e5, (masAntigua ? new Date(masAntigua).getTime() : Date.now()) - 7 * 864e5)).toISOString().slice(0, 10);
  const abonos = await abonosPendientes(pool, propia.id, desde);
  if (!abonos.length) return { pagadas: [], dudosas: 0 };
  const quien = await identificador(organizacionId, deps);
  // Lo que cada empresa debe de su factura mensual: si el abono es eso, no es de contratos.
  const { cobrosPendientes } = deps.cobrosPendientes ? deps : await import('../flow/pagosFlow.js');
  const deuda = new Map();
  for (const cb of await cobrosPendientes(organizacionId).catch(() => [])) {
    if (!deuda.has(cb.empresaId)) deuda.set(cb.empresaId, new Set());
    deuda.get(cb.empresaId).add(Math.round(cb.saldo));
  }

  const candidatos = [];
  for (const a of abonos) {
    const suyos = [];
    for (const g of grupos.values()) {
      const via = quien(a.descripcion, g.empresaId, g.razonSocial);
      if (!via || via.endsWith('_varias')) continue;
      const k = cuantosPaga(a.abono, g.solicitudes);
      if (!k) continue;
      if (deuda.get(g.empresaId)?.has(Math.round(a.abono))) continue;
      // Un abono que llegó antes del envío más antiguo no los paga.
      if (g.solicitudes[0].enviadoAt && a.fecha < new Date(new Date(g.solicitudes[0].enviadoAt).getTime() - 3 * 864e5).toISOString().slice(0, 10)) continue;
      suyos.push({ abono: a, grupo: g, k, via });
    }
    if (suyos.length === 1) candidatos.push(suyos[0]);
  }
  // Una empresa con DOS abonos que calzan: no se adivina cuál.
  const porEmpresa = new Map();
  for (const x of candidatos) porEmpresa.set(x.grupo.empresaId, (porEmpresa.get(x.grupo.empresaId) || 0) + 1);
  const pagadas = [];
  let dudosas = 0;
  for (const x of candidatos) {
    if (porEmpresa.get(x.grupo.empresaId) > 1) { dudosas++; continue; }
    try {
      const r = await registrarPago({
        organizacionId, ids: x.grupo.solicitudes.slice(0, x.k).map((s) => s.id), movimientoId: x.abono.id,
        medio: 'transferencia', via: 'automatico', usuario: null,
      }, deps);
      pagadas.push({ ...r, glosa: x.abono.descripcion, via: x.via });
    } catch (e) {
      dudosas++;
      console.warn(`⚠️ [Contratos] El abono ${x.abono.id} no se ligó solo: ${e.message}`);
    }
  }
  return { pagadas, dudosas };
}

/**
 * Cada 30 minutos, de 8 a 22: la cartola que entró se cruza sola con los
 * contratos por pagar. Se apaga con CONTRATOS_PAGO_AUTO=0.
 */
export async function iniciarConciliacionContratos() {
  if (process.env.CONTRATOS_PAGO_AUTO === '0') return;
  const { default: cron } = await import('node-cron');
  const { organizacionDelSistema } = await import('../../utils/credencialesFacturacion.js');
  let corriendo = false;
  cron.schedule('*/30 8-22 * * *', async () => {
    if (corriendo) return;
    corriendo = true;
    try {
      const organizacionId = await organizacionDelSistema();
      if (!organizacionId) return;
      const { rows: [t] } = await pool.query(`SELECT to_regclass('public.rrhh_solicitud_contrato') IS NOT NULL AS hay`);
      if (!t.hay) return;
      const r = await conciliarAutomatico({ organizacionId });
      if (r.pagadas.length) {
        const { registrar } = await import('../../utils/bitacora.js');
        for (const p of r.pagadas) {
          await registrar({ user: { organizacionId, nombre: 'Automático' } }, {
            modulo: 'rrhh', accion: 'solicitud_contrato_pago', entidad: 'solicitud_contrato',
            descripcion: `Pago automático de ${p.pagadas} contrato(s) de ${p.empresa}: ${pesos(p.total)} (cartola: ${p.glosa})`,
            detalle: { movimientoId: p.movimientoId },
          });
        }
      }
    } catch (e) {
      console.warn('⚠️ [Contratos] Conciliación automática:', e.message);
    } finally { corriendo = false; }
  }, { timezone: 'America/Santiago' });
}

// ---------------------------------------------------------------------------
// LA PLANILLA DEL GOOGLE FORM
// ---------------------------------------------------------------------------
async function prepararPlanilla(organizacionId, texto) {
  if (String(texto || '').length > 3_000_000) throw new ErrorContrato('La planilla es muy grande: pégala por partes.');
  const { filas, columnasFaltantes } = leerPlanillaContratos(texto);
  if (columnasFaltantes.length) {
    throw new ErrorContrato(`No reconozco la planilla: faltan las columnas ${columnasFaltantes.join(', ')}. Copia desde Google Sheets incluyendo la fila de títulos.`);
  }
  const ruts = [...new Set(filas.map((f) => f.empresa.rut).filter(rutValido))];
  const { rows: emps } = ruts.length ? await pool.query(
    `SELECT e.id, e.rut_hash, e.razon_social, NULLIF(ec.clave_unica_password_encrypted, '') AS clave
       FROM empresa e LEFT JOIN empresa_credenciales ec ON ec.empresa_id = e.id
      WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.rut_hash = ANY($2::text[])`,
    [organizacionId, ruts.map(hashRut)]) : { rows: [] };
  const porHash = new Map(emps.map((e) => [e.rut_hash, e]));
  const { rows: ya } = await pool.query(
    `SELECT import_llave FROM rrhh_solicitud_contrato WHERE organizacion_id = $1::uuid AND import_llave = ANY($2::text[])`,
    [organizacionId, filas.map((f) => f.llave)]);
  const importadas = new Set(ya.map((r) => r.import_llave));
  // La Clave Única de cada empresa: la del envío más reciente que la traiga.
  const ultimaClave = new Map();
  for (const f of filas) {
    if (!f.claveUnica || !rutValido(f.empresa.rut)) continue;
    const prev = ultimaClave.get(f.empresa.rut);
    if (!prev || String(f.enviadoAt || '') >= String(prev.enviadoAt || '')) ultimaClave.set(f.empresa.rut, f);
  }
  return filas.map((f) => {
    const e = rutValido(f.empresa.rut) ? porHash.get(hashRut(f.empresa.rut)) : null;
    const lleva = f.claveUnica && ultimaClave.get(f.empresa.rut) === f;
    const guardada = e ? leer(e.clave) : null;
    const clave = !lleva ? 'no' : !e ? 'por_confirmar' : !guardada ? 'guardada' : guardada === f.claveUnica ? 'igual' : 'por_confirmar';
    return { ...f, empresaCrm: e || null, yaImportada: importadas.has(f.llave), clave };
  });
}

/** Lo que haría la importación, sin escribir nada. Nunca devuelve las claves. */
export async function previsualizarPlanilla({ organizacionId, texto }) {
  const filas = await prepararPlanilla(organizacionId, texto);
  const nuevas = filas.filter((f) => !f.yaImportada);
  return {
    filas: filas.map((f) => ({
      n: f.n, enviadoAt: f.enviadoAt, empresa: f.empresaCrm?.razon_social || f.empresa.razonSocial, empresaRut: f.empresa.rut,
      enCrm: Boolean(f.empresaCrm), trabajador: nombreTrabajador(f.datos) || '(sin nombre)', trabajadorRut: f.datos.rut,
      cargo: f.datos.cargo, pagado: f.pagado, realizado: f.realizado, claveUnica: f.clave, avisos: f.avisos, yaImportada: f.yaImportada,
    })),
    resumen: {
      filas: filas.length, nuevas: nuevas.length, yaImportadas: filas.length - nuevas.length,
      enCrm: nuevas.filter((f) => f.empresaCrm).length, sinCrm: nuevas.filter((f) => !f.empresaCrm).length,
      pagadas: nuevas.filter((f) => f.pagado).length, realizadas: nuevas.filter((f) => f.realizado).length,
      conAvisos: nuevas.filter((f) => f.avisos.length).length,
      claves: {
        guardar: nuevas.filter((f) => f.clave === 'guardada').length, iguales: nuevas.filter((f) => f.clave === 'igual').length,
        porConfirmar: nuevas.filter((f) => f.clave === 'por_confirmar').length,
      },
    },
  };
}

export async function importarPlanilla({ organizacionId, texto, usuario }) {
  const filas = (await prepararPlanilla(organizacionId, texto)).filter((f) => !f.yaImportada && (f.datos.nombres || f.datos.rut));
  return enTransaccion(async (c) => {
    let insertadas = 0;
    let claves = 0;
    const envios = new Map(); // misma empresa y mismo minuto = un envío
    for (const f of filas) {
      const e = f.empresaCrm;
      if (f.clave === 'guardada' && e) {
        if (await claveAFicha(c, { empresaId: e.id, rutRepresentante: f.rutRepresentante, claveCifrada: cifrar(f.claveUnica), soloSiFalta: true })) claves++;
      }
      const llaveEnvio = `${f.empresa.rut}|${String(f.enviadoAt || f.n).slice(0, 16)}`;
      if (!envios.has(llaveEnvio)) envios.set(llaveEnvio, randomUUID());
      const pagada = f.pagado === true;
      const { rowCount } = await c.query(
        `INSERT INTO rrhh_solicitud_contrato
           (organizacion_id, empresa_id, empresa_rut_encrypted, empresa_rut_hash, empresa_razon_social, rut_representante_encrypted,
            clave_unica_encrypted, clave_unica_estado, trabajador_nombre, trabajador_rut_encrypted, trabajador_rut_hash,
            datos, original, avisos, envio_id, origen, import_llave, enviado_at, estado, realizada_at, realizada_por,
            precio_neto, pagado_at, medio_pago, pago_via, pago_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::jsonb, $14::jsonb, $15, 'planilla', $16,
                 ($17::text)::timestamp AT TIME ZONE 'America/Santiago', $18::text,
                 CASE WHEN $18::text = 'realizada' THEN ($17::text)::timestamp AT TIME ZONE 'America/Santiago' END,
                 CASE WHEN $18::text = 'realizada' THEN 'Planilla Google' END, $19,
                 CASE WHEN $20::boolean THEN COALESCE(($17::text)::date, CURRENT_DATE) END, CASE WHEN $20::boolean THEN 'planilla' END,
                 CASE WHEN $20::boolean THEN 'planilla' END, CASE WHEN $20::boolean THEN $21::text END)
         ON CONFLICT (organizacion_id, import_llave) WHERE import_llave IS NOT NULL DO NOTHING`,
        [organizacionId, e?.id || null, cifrar(rutValido(f.empresa.rut) ? f.empresa.rut : f.empresa.rut || 'sin-rut'),
          rutValido(f.empresa.rut) ? hashRut(f.empresa.rut) : generateHash(`sin-rut:${f.empresa.rut || f.n}`),
          e?.razon_social || f.empresa.razonSocial || null, f.rutRepresentante ? cifrar(f.rutRepresentante) : null,
          f.clave === 'por_confirmar' ? cifrar(f.claveUnica) : null, f.clave === 'no' ? 'no_vino' : f.clave,
          nombreTrabajador(f.datos) || '(sin nombre)', rutValido(f.datos.rut) ? cifrar(f.datos.rut) : null,
          rutValido(f.datos.rut) ? hashRut(f.datos.rut) : null,
          JSON.stringify({ ...f.datos, rut: undefined }), JSON.stringify(f.original), JSON.stringify(f.avisos),
          envios.get(llaveEnvio), f.llave, f.enviadoAt, f.realizado === true ? 'realizada' : 'recibida',
          PRECIO_CONTRATO_NETO, pagada, `Planilla Google (importó ${nombre(usuario)})`]);
      insertadas += rowCount;
    }
    return { importadas: insertadas, clavesGuardadas: claves };
  });
}
