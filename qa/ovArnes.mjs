// ============================================================================
// ARNÉS DE LA OFICINA VIRTUAL · todo dentro de UNA transacción · 20-10-2026
// ----------------------------------------------------------------------------
// Las pruebas del módulo recorren el flujo completo contra la base real
// (Postgres de Supabase) SIN dejar rastro, y sin que la migración esté
// aplicada:
//
//   1. abre una conexión, BEGIN, y aplica la migración si las tablas no están;
//   2. hace que `pool.query` y `pool.connect` usen esa conexión: cada
//      transacción del código (`enTransaccion`) pasa a ser un SAVEPOINT, y cada
//      consulta suelta también (un error no aborta la transacción entera);
//   3. al cerrar: ROLLBACK. Nada de lo que se creó queda.
//
// Ningún correo sale (correos.envioDePrueba) y ningún robot del SII corre (se
// pasa uno de mentira). Lo que NO se puede probar así es la concurrencia real
// entre dos conexiones: todo va por una sola.
// ============================================================================
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { pool } from '../src/database/db.js';
import { calcularDv } from '../src/lib/rut.js';

const MIGRACION = fileURLToPath(new URL('../src/DatabaseThings/migrations/2026-10-20_oficina_virtual_venta.sql', import.meta.url));

export async function abrirTransaccion() {
  const c = await pool.connect();
  await c.query('BEGIN');
  const { rows: [t] } = await c.query(`SELECT to_regclass('public.ov_solicitud') AS t`);
  if (!t.t) await c.query(readFileSync(MIGRACION, 'utf8'));
  // Varios giros (22-10-2026): si la columna no está todavía, se agrega acá
  // dentro (y se deshace con todo lo demás). SOLO si falta: un ALTER TABLE,
  // aunque no cambie nada, toma la tabla en exclusiva hasta el ROLLBACK y
  // dejaba esperando a producción mientras corrían las pruebas (23-10-2026).
  const { rows: [col] } = await c.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = 'ov_solicitud' AND column_name = 'actividades'`);
  if (!col) await c.query(readFileSync(fileURLToPath(new URL('../src/DatabaseThings/migrations/2026-10-22_ov_actividades.sql', import.meta.url)), 'utf8'));
  // Pagos, modo prueba y prospectos (23-10-2026). Sin esa migración el código
  // nuevo no corre. QA_MIGRAR=1 la aplica acá dentro, pero toma empresa,
  // persona, cobro_mensual, tarea y las de WhatsApp en exclusiva hasta el
  // ROLLBACK: solo para una corrida corta, con producción tranquila.
  const { rows: [mig] } = await c.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = 'empresa' AND column_name = 'es_prueba'`);
  if (!mig) {
    if (process.env.QA_MIGRAR !== '1') {
      await c.query('ROLLBACK'); c.release();
      throw new Error('Falta aplicar la migración 2026-10-23_pagos_prueba_prospectos.sql (o correr con QA_MIGRAR=1).');
    }
    await c.query(`SET LOCAL lock_timeout = '5s'`);
    await c.query(readFileSync(fileURLToPath(new URL('../src/DatabaseThings/migrations/2026-10-23_pagos_prueba_prospectos.sql', import.meta.url)), 'utf8'));
  }

  // LOS CANDADOS, CON OTRO NOMBRE · 22-12-2026. Esta transacción dura lo que dura
  // la suite (hasta 7 minutos) y sus candados, hasta el ROLLBACK. Con los mismos
  // nombres de producción, «Enviar al cliente» de un contrato real quedó esperando
  // a las pruebas. Con prefijo propio, nadie de afuera los espera.
  const aislar = (texto, params) => (typeof texto === 'string' && /pg_(try_)?advisory/i.test(texto) && Array.isArray(params)
    ? params.map((x) => (typeof x === 'string' ? `qa:${process.pid}:${x}` : x)) : params);
  // Y si algo de producción tiene tomada una fila, la prueba falla: no se queda en la cola.
  await c.query(`SET LOCAL lock_timeout = '8s'`);

  const original = { query: pool.query.bind(pool), connect: pool.connect.bind(pool) };
  let n = 0;
  // Las consultas van de a una por la misma conexión, en orden.
  let cola = Promise.resolve();
  const enCola = (fn) => { const r = cola.then(fn, fn); cola = r.catch(() => {}); return r; };
  const suelta = (texto, params) => enCola(async () => {
    const sp = `q${++n}`;
    await c.query(`SAVEPOINT ${sp}`);
    try { const r = await c.query(texto, aislar(texto, params)); await c.query(`RELEASE SAVEPOINT ${sp}`); return r; }
    catch (e) { await c.query(`ROLLBACK TO SAVEPOINT ${sp}`); throw e; }
  });
  pool.query = (texto, params) => suelta(texto, params);
  pool.connect = async () => {
    const sp = `t${++n}`;
    return {
      query: (texto, params) => {
        const sql = typeof texto === 'string' ? texto.trim().toUpperCase() : '';
        if (sql === 'BEGIN') return enCola(() => c.query(`SAVEPOINT ${sp}`));
        if (sql === 'COMMIT') return enCola(() => c.query(`RELEASE SAVEPOINT ${sp}`));
        if (sql === 'ROLLBACK') return enCola(() => c.query(`ROLLBACK TO SAVEPOINT ${sp}`).then(() => c.query(`RELEASE SAVEPOINT ${sp}`)));
        return enCola(() => c.query(texto, aislar(texto, params)));
      },
      release: () => {},
    };
  };
  return {
    c,
    q: (texto, params) => suelta(texto, params),
    async cerrar() {
      await cola.catch(() => {});
      pool.query = original.query; pool.connect = original.connect;
      await c.query('ROLLBACK').catch(() => {});
      c.release();
      await pool.end().catch(() => {});
    },
  };
}

/** La organización que vende (V&O). */
export async function orgVyO(q) {
  const { rows: [o] } = await q(`SELECT id FROM organizacion WHERE nombre = 'VOLLAIRE & OLIVOS SIMPLE PYME LTDA'`);
  return o.id;
}

/** Un enlace de Flow de mentira: una fila en pago_flow, como la dejaría crearEnlace. */
export const flowDeMentira = (q) => {
  const llamadas = [];
  const crearEnlace = async ({ organizacionId, origen, asunto, monto, email, detalle }) => {
    llamadas.push({ organizacionId, origen, asunto, monto, email, detalle });
    const orden = `QA-OV-${Date.now()}-${llamadas.length}`;
    const { rows: [pago] } = await q(
      `INSERT INTO pago_flow (organizacion_id, commerce_order, token, url, origen, asunto, detalle, monto, email, estado, vence_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, 'pendiente', now() + interval '1 day') RETURNING *`,
      [organizacionId, orden, `tok-${orden}`, `https://flow.example/pagar/${orden}`, origen, asunto, JSON.stringify(detalle), monto, email]);
    return { pago, enlace: pago.url, reutilizado: false };
  };
  return { crearEnlace, llamadas };
};

/** Flow confirma (o rechaza) el pago de una solicitud. */
export async function flowConfirma(q, pagoFlowId, estado = 'pagado') {
  const { rows: [p] } = await q(
    // Los dos ::text: $2 aparece dos veces y Postgres deduciría dos tipos.
    `UPDATE pago_flow SET estado = $2::text, fecha_pago = CASE WHEN $2::text = 'pagado' THEN now() ELSE fecha_pago END WHERE id = $1 RETURNING *`,
    [pagoFlowId, estado]);
  return p;
}

/**
 * El robot de la factura, de mentira, que deja en la base lo mismo que el real
 * (factura_manual.mjs con empresa_id 'EXTERNO'): busca la empresa por el hash
 * del RUT o la crea SIN plan con giro «Por definir», y registra el cobro con el
 * folio (asegurarCobroDeFactura). `falla` hace que lance como el robot caído.
 */
// Un solo contador para todos los robots: el SII nunca repite un folio.
let folio = 990000;
export function robotDeMentira(q, { falla = null } = {}) {
  const llamadas = [];
  const robot = async (datos, credenciales) => {
    llamadas.push({ datos, credenciales });
    if (falla) throw new Error(falla);
    const rut = `${datos.rutReceptor}-${datos.dvReceptor}`;
    const hash = createHash('sha256').update(rut).digest('hex');
    let { rows: [e] } = await q(`SELECT id FROM empresa WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [hash, datos.organizacion_id]);
    if (!e) {
      ({ rows: [e] } = await q(
        `INSERT INTO empresa (razon_social, rut_hash, giro, regimen_tributario, activo, organizacion_id)
         VALUES ($1, $2, 'Por definir', 'Por definir', true, $3) RETURNING id`, [datos.razonSocial, hash, datos.organizacion_id]));
    }
    folio++;
    const neto = Number(datos.producto.precio);
    await q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision)
       VALUES ($1, $2, ($3 || '-01')::date, $4, $5, $6, '33', 'PENDIENTE_PAGO', now())`,
      // El cobro guarda el NETO en los dos montos, como asegurarCobroDeFactura
      // (cobroDeFactura.js: «el cobro guarda el neto, no el total con IVA»).
      [datos.organizacion_id, e.id, datos.periodoServicio, neto, neto, String(folio)]);
    return { ok: true, folio: String(folio), correoEnviado: true };
  };
  return { robot, llamadas };
}
export const CANDADO_LIBRE = { claveDeCuenta: () => 'qa', cuentaOcupada: () => null, tomarCuenta: () => {}, soltarCuenta: () => {} };
export const CANDADO_OCUPADO = { ...CANDADO_LIBRE, cuentaOcupada: () => ({ etiqueta: 'otro robot' }) };
export const CREDENCIALES = () => ({ DTE_RUT: '1', DTE_DV: '9', DTE_PASS: 'qa' });

// RUT válidos que no son de nadie del CRM (lo comprueba `rutLibres`).
export const rutPrueba = (cuerpo) => `${cuerpo}-${calcularDv(String(cuerpo))}`;
export const RUT_EMPRESA = rutPrueba(77990111);
export const RUT_REP = rutPrueba(15990111);
export const RUT_PERSONA = rutPrueba(15990222);
export async function rutLibres(q) {
  const hashes = [RUT_EMPRESA, RUT_REP, RUT_PERSONA].map((r) => createHash('sha256').update(r).digest('hex'));
  const { rows } = await q(`SELECT count(*)::int AS n FROM empresa WHERE rut_hash = ANY($1::text[])`, [hashes]);
  return rows[0].n === 0;
}

export const DATOS_EMPRESA = {
  tipoCliente: 'empresa', razonSocial: 'COMERCIAL QA FICTICIA SPA', rutEmpresa: RUT_EMPRESA,
  repNombre: 'Juana Prueba Soto', repRut: RUT_REP, repDireccion: 'Avenida Los Aromos 1234, depto. 56',
  repComuna: 'Ñuñoa', repCorreo: 'qa-ov@ejemplo.invalid', repTelefono: '9 1234 5678',
  giro: 'Servicios de consultoría', codigoActividad: '620200', situacion: 'nueva',
  // Contrato nuevo (16-11-2026): obligatorio, va en el ANEXO A.
  operacion: 'Consultoría informática para pymes; trabajo remoto desde Ñuñoa.',
};
export const DATOS_PERSONA = (categoriaSii) => ({
  tipoCliente: 'persona', categoriaSii, repNombre: 'Juan Prueba Rojas', repRut: RUT_PERSONA,
  repDireccion: 'Pasaje Las Rosas 45', repComuna: 'Maipú', repCorreo: 'qa-ov-persona@ejemplo.invalid',
  repTelefono: '+56 9 8765 4321', giro: 'Asesorías', codigoActividad: '702000', situacion: 'traslado',
  domicilioActual: 'Calle Antigua 99, Santiago',
  operacion: 'Asesorías a domicilio en Maipú; atiendo en las casas de los clientes.',
});
