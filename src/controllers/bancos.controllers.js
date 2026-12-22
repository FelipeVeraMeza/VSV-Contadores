import { pool } from '../database/db.js';
import { empresasDeLaOrganizacion, empresaPermitida, empresasVisibles, empresaEsValida } from '../utils/scope.js';
// Nuevas herramientas de Node.js nativas para ejecutar el script
import { exec } from 'child_process';
import util from 'util';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { validateRut } from '../lib/rut.js';
import { esFechaValida } from '../lib/hoyChile.js';
import { encrypt, decrypt } from '../utils/crypto.js';
import { periodosCerrados } from '../services/bancos/comun.js';
import { despuesDeSincronizar } from '../services/bancos/avisos.js';
import { credencialesBancoDelEnv, usaClaveDelEnv } from '../utils/credencialesBanco.js';
import {
    fusionarCartola, EN_LINEA, bancoConRobot, nombreBanco, numeroCuentaValido, enmascararUsuario, TIPOS_CUENTA, BANCOS,
} from '../lib/cartola.js';

const execPromise = util.promisify(exec);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// SIN supabase-js · 30-09-2026
// Este módulo era el único que hablaba con la base por la API de Supabase, con
// una clave `sb_secret_` guardada bajo VITE_ (SEC-003). Esa clave ya no es
// válida («Unregistered API key») y TODO Bancos respondía 500. La tabla vive en
// el mismo Postgres que el resto del sistema: se lee con el pool, como todo lo
// demás, y la clave deja de hacer falta.
//
// Las columnas se devuelven con la MISMA forma que daba la API: la fecha como
// texto AAAA-MM-DD (el anti-duplicados la compara así) y los montos como
// número, no como texto (pg devuelve `numeric` como string).
//
// CUENTAS BANCARIAS · 07-10-2026
// Cada movimiento pertenece ahora a una CUENTA (cuenta_bancaria): una empresa
// puede tener BCI y cualquier otro banco, cada uno con su cartola. La conexión
// del robot (RUT y clave de la banca en línea) puede quedar GUARDADA, cifrada,
// para no volver a ingresarla en cada sincronización.
const COLUMNAS_MOV = `id, empresa_id, cuenta_id, banco, numero_cuenta, to_char(fecha, 'YYYY-MM-DD') AS fecha,
    oficina, descripcion, documento, cargo::float8 AS cargo, abono::float8 AS abono,
    saldo::float8 AS saldo, created_at, estado, nota_conciliacion, conciliado_nombre`;

// Movimientos ya guardados de una cuenta, para descartar los repetidos antes de
// insertar. Antes se comparaba contra toda la empresa: con dos cuentas, un
// movimiento igual en la otra cuenta se tomaba por repetido.
const movimientosExistentes = async (cuentaId) => (await pool.query(
    `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, documento, oficina,
            cargo::float8 AS cargo, abono::float8 AS abono, saldo::float8 AS saldo
       FROM movimientos_bancarios
      WHERE cuenta_id = $1`, [cuentaId])).rows;

// Inserta en tandas: una cartola puede traer cientos de filas y Postgres admite
// hasta 65.535 parámetros por consulta.
//
// TODA LA CARTOLA O NADA · 03-10-2026
// Las tandas iban sueltas: si la segunda fallaba, la primera ya estaba guardada
// y la pantalla decía «error». Al reintentar, el anti-duplicados descartaba las
// de la primera tanda y la cartola quedaba bien… pero solo si alguien
// reintentaba; si no, quedaba media. Ahora es una transacción.
//
// `cambios` (04-12-2026): filas «En línea» que el banco completó (nombre, número,
// saldo). Van en la misma transacción que las nuevas.
const guardarMovimientos = async (filas, cambios = []) => {
    const CAMPOS = ['empresa_id', 'cuenta_id', 'banco', 'numero_cuenta', 'fecha', 'oficina', 'descripcion', 'documento', 'cargo', 'abono', 'saldo'];
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        for (let i = 0; i < filas.length; i += 500) {
            const tanda = filas.slice(i, i + 500);
            const valores = [];
            const marcas = tanda.map((f, k) => {
                CAMPOS.forEach(c => valores.push(f[c] ?? null));
                return `(${CAMPOS.map((_, j) => `$${k * CAMPOS.length + j + 1}`).join(', ')})`;
            });
            await client.query(
                `INSERT INTO movimientos_bancarios (${CAMPOS.join(', ')}) VALUES ${marcas.join(', ')}`, valores);
        }
        if (cambios.length) {
            const col = (c) => cambios.map((m) => m[c] ?? null);
            await client.query(
                `UPDATE movimientos_bancarios m
                    SET fecha = x.fecha, oficina = x.oficina, descripcion = x.descripcion,
                        documento = x.documento, saldo = x.saldo
                   FROM unnest($1::uuid[], $2::date[], $3::text[], $4::text[], $5::text[], $6::numeric[])
                        AS x(id, fecha, oficina, descripcion, documento, saldo)
                  WHERE m.id = x.id`,
                [col('id'), col('fecha'), col('oficina'), col('descripcion'), col('documento'), col('saldo')]);
        }
        await client.query('COMMIT');
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
};

// LA HUELLA DE UN MOVIMIENTO, para el anti-duplicados, vive en lib/cartola.js
// (fusionarCartola). Desde el 07-10-2026 compara la glosa sin mayúsculas ni
// tildes: la cartola de abril entró dos veces —Excel en MAYÚSCULAS y robot en
// minúsculas— y las 115 filas pasaron por nuevas.

// Un monto de cartola: número finito y no negativo (cargo y abono van en
// columnas separadas, el signo lo da la columna). El saldo sí puede ser negativo
// (cuenta sobregirada).
const montoValido = (v, { permiteNegativo = false } = {}) => {
    if (v === undefined || v === null || v === '') return true;
    const n = Number(v);
    return Number.isFinite(n) && (permiteNegativo || n >= 0);
};
const MAX_FILAS_CARTOLA = 20000;
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// =============================================================================
// EL PORTERO — el mismo criterio que Contabilidad y Remuneraciones
// -----------------------------------------------------------------------------
// Estos endpoints tomaban `empresaId` del query y lo usaban tal cual: no
// comprobaban ni que la empresa fuera de la organización de quien pregunta, ni
// que la tuviera asignada. Con el id a mano se leía —y se escribía— la cartola
// bancaria de cualquier empresa. El filtro por organización existía SOLO en la
// vista global, no al elegir una empresa concreta.
// =============================================================================
const puedeVerEmpresa = async (req, empresaId) => {
    if (!empresaId) return null;                 // vista global: se acota aparte
    return (await empresaPermitida(req, empresaId)) ? null : 'No tienes acceso a los movimientos de esa empresa.';
};
const sinAcceso = (res, motivo) => res.status(403).json({ message: motivo });
const limpiarEmpresa = (v) => (empresaEsValida(v) ? v : null);

// Las empresas que entran en la vista «Todas mis empresas» de quien pregunta.
const empresasDeLaVista = async (req) => (await empresasVisibles(req)) ?? await empresasDeLaOrganizacion(req);

// La cuenta, si existe, está activa y es de una empresa que quien pregunta
// puede ver. null en cualquier otro caso (se responde 404, sin decir por qué).
export const cuentaPermitida = async (req, cuentaId) => {
    if (!cuentaId || !RE_UUID.test(String(cuentaId))) return null;
    const { rows } = await pool.query('SELECT * FROM cuenta_bancaria WHERE id = $1 AND activo', [cuentaId]);
    if (!rows[0]) return null;
    return (await empresaPermitida(req, rows[0].empresa_id)) ? rows[0] : null;
};

// La cuenta de un banco de la empresa; si no hay, la crea (sin número). Es lo
// que usan la carga de cartola y la conexión «antiguas», que solo saben la
// empresa y el banco.
const cuentaDeEmpresaYBanco = async (req, empresaId, banco) => {
    const b = String(banco || 'BCI').toUpperCase().slice(0, 40);
    const { rows } = await pool.query(
        `SELECT * FROM cuenta_bancaria WHERE empresa_id = $1 AND banco = $2 AND activo
          ORDER BY (numero_cuenta IS NULL), created_at LIMIT 1`, [empresaId, b]);
    if (rows[0]) return rows[0];
    const { rows: nueva } = await pool.query(
        `INSERT INTO cuenta_bancaria (organizacion_id, empresa_id, banco, creado_por)
         SELECT e.organizacion_id, e.id, $2, $3 FROM empresa e WHERE e.id = $1
         ON CONFLICT DO NOTHING RETURNING *`, [empresaId, b, req.user?.usuarioId || null]);
    if (nueva[0]) return nueva[0];
    // Otro pedido la creó en el mismo instante.
    return (await pool.query(
        'SELECT * FROM cuenta_bancaria WHERE empresa_id = $1 AND banco = $2 AND activo ORDER BY created_at LIMIT 1',
        [empresaId, b])).rows[0];
};

// Lo que se muestra de una cuenta. NUNCA la clave; del usuario solo la máscara.
const cuentaParaMostrar = (c) => ({
    id: c.id,
    empresa_id: c.empresa_id,
    razon_social: c.razon_social ?? null,
    banco: c.banco,
    banco_nombre: nombreBanco(c.banco),
    numero_cuenta: c.numero_cuenta,
    tipo: c.tipo,
    alias: c.alias,
    moneda: c.moneda,
    tiene_robot: bancoConRobot(c.banco),
    // La de la oficina entra con la clave del .env (30-11-2026): para la
    // pantalla es una conexión guardada más, marcada como «del sistema».
    conexion_guardada: Boolean(c.usuario_encrypted && c.clave_encrypted) || c.clave_env === true,
    conexion_sistema: c.clave_env === true,
    usuario_mascara: c.usuario_encrypted ? enmascararUsuario(decrypt(c.usuario_encrypted))
        : c.clave_env === true ? enmascararUsuario(credencialesBancoDelEnv()?.usuario || '') : null,
    // Se descarga sola cada 3 horas, de 08:00 a 23:00 (utils/sincronizacionBanco.js).
    automatica: bancoConRobot(c.banco) && (Boolean(c.usuario_encrypted && c.clave_encrypted) || c.clave_env === true),
    credenciales_at: c.credenciales_at,
    ultima_sincronizacion: c.ultima_sincronizacion,
    ultimo_resultado: c.ultimo_resultado,
    movimientos: c.movimientos ?? 0,
    desde: c.desde ?? null,
    hasta: c.hasta ?? null,
    por_conciliar: c.por_conciliar ?? 0,
});

const CONSULTA_CUENTAS = `
    SELECT c.*, e.razon_social, e.es_principal,
           (SELECT count(*)::int FROM movimientos_bancarios m WHERE m.cuenta_id = c.id) AS movimientos,
           (SELECT to_char(min(m.fecha), 'YYYY-MM-DD') FROM movimientos_bancarios m WHERE m.cuenta_id = c.id) AS desde,
           (SELECT to_char(max(m.fecha), 'YYYY-MM-DD') FROM movimientos_bancarios m WHERE m.cuenta_id = c.id) AS hasta,
           (SELECT count(*)::int FROM movimientos_bancarios m
             WHERE m.cuenta_id = c.id AND m.abono > 0 AND COALESCE(m.estado, 'PENDIENTE') = 'PENDIENTE') AS por_conciliar
      FROM cuenta_bancaria c
      JOIN empresa e ON e.id = c.empresa_id
     WHERE c.activo AND c.empresa_id = ANY($1::uuid[])
     ORDER BY e.razon_social, (c.banco <> 'BCI'), c.created_at`;

// =============================================================================
// CUENTAS
// =============================================================================
export const listarCuentas = async (req, res) => {
    try {
        const empresaId = limpiarEmpresa(req.query.empresaId);
        let ids;
        if (empresaId) {
            const motivo = await puedeVerEmpresa(req, empresaId);
            if (motivo) return sinAcceso(res, motivo);
            ids = [empresaId];
        } else if (req.user?.rol === 'Administrador') {
            ids = await empresasDeLaVista(req);
        } else {
            return res.status(200).json({ cuentas: [], bancos: BANCOS, tipos: TIPOS_CUENTA });
        }
        if (!ids.length) return res.status(200).json({ cuentas: [], bancos: BANCOS, tipos: TIPOS_CUENTA });
        const { rows } = await pool.query(CONSULTA_CUENTAS, [ids]);
        for (const c of rows) c.clave_env = await usaClaveDelEnv(c);
        res.status(200).json({ cuentas: rows.map(cuentaParaMostrar), bancos: BANCOS, tipos: TIPOS_CUENTA });
    } catch (error) {
        console.error('Error al listar cuentas bancarias:', error);
        res.status(500).json({ message: 'No se pudieron leer las cuentas bancarias.' });
    }
};

// Los datos de una cuenta que llegan del formulario, revisados. Devuelve
// { error } o { datos }. `parcial`: al editar, lo que no viene no se toca.
const datosDeCuenta = (body = {}, { parcial = false } = {}) => {
    const datos = {};
    if (!parcial || body.banco !== undefined) {
        const banco = String(body.banco || '').toUpperCase().trim();
        if (!BANCOS.some((b) => b.id === banco)) return { error: 'Elige el banco de la lista.' };
        datos.banco = banco;
    }
    if (!parcial || body.numeroCuenta !== undefined) {
        const n = body.numeroCuenta === null || body.numeroCuenta === undefined ? '' : String(body.numeroCuenta).trim();
        if (!numeroCuentaValido(n)) return { error: 'El número de cuenta solo lleva dígitos y guiones (4 a 30).' };
        datos.numero_cuenta = n || null;
    }
    if (!parcial || body.tipo !== undefined) {
        const tipo = String(body.tipo || 'corriente').toLowerCase();
        if (!TIPOS_CUENTA.includes(tipo)) return { error: 'Tipo de cuenta no válido.' };
        datos.tipo = tipo;
    }
    if (!parcial || body.alias !== undefined) {
        const alias = String(body.alias ?? '').replace(/\s+/g, ' ').trim();
        if (alias.length > 80) return { error: 'El alias admite hasta 80 caracteres.' };
        datos.alias = alias || null;
    }
    return { datos };
};

// RUT y clave de la banca en línea, revisados. null si no vienen.
const credencialesDe = (body = {}) => {
    const usuario = typeof body.usuario === 'string' ? body.usuario.trim() : (typeof body.rut === 'string' ? body.rut.trim() : '');
    const clave = typeof body.clave === 'string' ? body.clave : '';
    if (!usuario && !clave) return { credenciales: null };
    if (!usuario || !clave) return { error: 'Para guardar la conexión se necesitan el RUT y la clave.' };
    if (!validateRut(usuario)) return { error: 'El RUT de acceso al banco no es válido.' };
    if (clave.length > 100) return { error: 'La clave es demasiado larga.' };
    return { credenciales: { usuario, clave } };
};

const cifrarCredenciales = ({ usuario, clave }) => {
    const u = encrypt(usuario);
    const c = encrypt(clave);
    if (!u || !c) throw new Error('SIN_LLAVE');
    return { u, c };
};

const errorDeUnicidad = (e) => e?.code === '23505';

export const crearCuenta = async (req, res) => {
    try {
        const empresaId = limpiarEmpresa(req.body?.empresaId);
        if (!empresaId) return res.status(400).json({ message: 'Elige la empresa dueña de la cuenta.' });
        const motivo = await puedeVerEmpresa(req, empresaId);
        if (motivo) return sinAcceso(res, motivo);

        const { error, datos } = datosDeCuenta(req.body);
        if (error) return res.status(400).json({ message: error });
        const cred = credencialesDe(req.body);
        if (cred.error) return res.status(400).json({ message: cred.error });
        if (cred.credenciales && !bancoConRobot(datos.banco)) {
            return res.status(400).json({ message: `Para ${nombreBanco(datos.banco)} todavía no hay sincronización automática: su cartola se sube en Excel.` });
        }
        const cif = cred.credenciales ? cifrarCredenciales(cred.credenciales) : null;

        const { rows } = await pool.query(
            `INSERT INTO cuenta_bancaria (organizacion_id, empresa_id, banco, numero_cuenta, tipo, alias,
                                          usuario_encrypted, clave_encrypted, credenciales_at, creado_por)
             SELECT e.organizacion_id, e.id, $2, $3, $4, $5, $6, $7, CASE WHEN $6::text IS NULL THEN NULL ELSE now() END, $8
               FROM empresa e WHERE e.id = $1
             RETURNING *`,
            [empresaId, datos.banco, datos.numero_cuenta, datos.tipo, datos.alias, cif?.u ?? null, cif?.c ?? null, req.user?.usuarioId || null]);
        res.status(201).json({ cuenta: cuentaParaMostrar(rows[0]), message: 'Cuenta agregada.' });
    } catch (error) {
        if (errorDeUnicidad(error)) return res.status(409).json({ message: 'Esa cuenta ya está registrada en la empresa.' });
        if (error.message === 'SIN_LLAVE') return res.status(500).json({ message: 'El servidor no tiene la llave de cifrado (ENCRYPTION_KEY): la conexión no se puede guardar.' });
        console.error('Error al crear cuenta bancaria:', error);
        res.status(500).json({ message: 'No se pudo agregar la cuenta.' });
    }
};

export const editarCuenta = async (req, res) => {
    try {
        const cuenta = await cuentaPermitida(req, req.params.id);
        if (!cuenta) return res.status(404).json({ message: 'La cuenta no existe.' });

        const { error, datos } = datosDeCuenta(req.body, { parcial: true });
        if (error) return res.status(400).json({ message: error });
        const cred = credencialesDe(req.body);
        if (cred.error) return res.status(400).json({ message: cred.error });
        const banco = datos.banco ?? cuenta.banco;
        if (cred.credenciales && !bancoConRobot(banco)) {
            return res.status(400).json({ message: `Para ${nombreBanco(banco)} todavía no hay sincronización automática.` });
        }
        // Cambiar de banco deja inservible la conexión guardada (es de otro banco).
        const olvidar = req.body?.olvidarConexion === true || (datos.banco && datos.banco !== cuenta.banco);
        const cif = cred.credenciales ? cifrarCredenciales(cred.credenciales) : null;

        const sets = [];
        const valores = [];
        for (const [campo, valor] of Object.entries(datos)) {
            valores.push(valor);
            sets.push(`${campo} = $${valores.length}`);
        }
        if (cif) {
            valores.push(cif.u); sets.push(`usuario_encrypted = $${valores.length}`);
            valores.push(cif.c); sets.push(`clave_encrypted = $${valores.length}`);
            sets.push('credenciales_at = now()');
        } else if (olvidar) {
            sets.push('usuario_encrypted = NULL', 'clave_encrypted = NULL', 'credenciales_at = NULL');
        }
        if (!sets.length) return res.status(200).json({ cuenta: cuentaParaMostrar(cuenta), message: 'Sin cambios.' });
        sets.push('updated_at = now()');
        valores.push(cuenta.id);
        const { rows } = await pool.query(
            `UPDATE cuenta_bancaria SET ${sets.join(', ')} WHERE id = $${valores.length} RETURNING *`, valores);
        // Los movimientos ya guardados llevan el banco y el número escritos.
        if (datos.banco !== undefined || datos.numero_cuenta !== undefined) {
            await pool.query('UPDATE movimientos_bancarios SET banco = $2, numero_cuenta = $3 WHERE cuenta_id = $1',
                [cuenta.id, rows[0].banco, rows[0].numero_cuenta]);
        }
        res.status(200).json({
            cuenta: cuentaParaMostrar(rows[0]),
            message: cif ? 'Conexión guardada.' : olvidar ? 'Conexión olvidada: la próxima vez se pedirán el RUT y la clave.' : 'Cuenta actualizada.',
        });
    } catch (error) {
        if (errorDeUnicidad(error)) return res.status(409).json({ message: 'Ya hay otra cuenta igual en la empresa.' });
        if (error.message === 'SIN_LLAVE') return res.status(500).json({ message: 'El servidor no tiene la llave de cifrado (ENCRYPTION_KEY): la conexión no se puede guardar.' });
        console.error('Error al editar cuenta bancaria:', error);
        res.status(500).json({ message: 'No se pudo actualizar la cuenta.' });
    }
};

// Archivar: la cuenta deja de aparecer y su conexión se borra. Sus movimientos
// NO se borran (son la historia contable de la empresa) y siguen en la vista
// «Todas las cuentas».
export const archivarCuenta = async (req, res) => {
    try {
        const cuenta = await cuentaPermitida(req, req.params.id);
        if (!cuenta) return res.status(404).json({ message: 'La cuenta no existe.' });
        await pool.query(
            `UPDATE cuenta_bancaria SET activo = false, usuario_encrypted = NULL, clave_encrypted = NULL,
                    credenciales_at = NULL, updated_at = now() WHERE id = $1`, [cuenta.id]);
        res.status(200).json({ message: 'Cuenta archivada. Sus movimientos se conservan.' });
    } catch (error) {
        console.error('Error al archivar cuenta bancaria:', error);
        res.status(500).json({ message: 'No se pudo archivar la cuenta.' });
    }
};

// =============================================================================
// EL ROBOT (BCI)
// -----------------------------------------------------------------------------
// UN ROBOT A LA VEZ · 02-10-2026
// El robot escribe siempre el MISMO archivo (cartolas_bci.json). Dos conexiones
// a la vez —dos empresas— se pisaban el archivo y la cartola de una podía
// terminar guardada en la otra. Y si una corrida fallaba después de escribirlo,
// el archivo quedaba ahí y la siguiente (de otra empresa) lo leía como propio.
// =============================================================================
let robotBancoOcupado = false;
const RUTA_JSON_ROBOT = path.resolve(__dirname, '../components/bancos/scripts/cartolas_bci.json');
const RUTA_ROBOT = path.resolve(__dirname, '../components/bancos/scripts/index.mjs');

class ErrorRobot extends Error {}

// Cuántos meses pedirle al banco: desde el de la última cartola cargada hasta
// el actual, ambos incluidos (el de la última puede estar incompleto). Sin
// cartola, 3. Tope 12: lo que muestra la banca en línea.
export const mesesQueFaltan = (ultimaFecha, hoy = new Date()) => {
    if (!ultimaFecha) return 3;
    const [a, m] = String(ultimaFecha).slice(0, 7).split('-').map(Number);
    if (!a || !m) return 3;
    const n = (hoy.getFullYear() - a) * 12 + (hoy.getMonth() + 1 - m) + 1;
    return Math.max(1, Math.min(12, n));
};

// Corre el robot con estas credenciales y devuelve las filas listas para
// guardar en la cuenta.
const ejecutarRobotBci = async (cuenta, { usuario, clave }, { meses = null, modo = null, desde = null } = {}) => {
    await fs.unlink(RUTA_JSON_ROBOT).catch(() => {});
    const rutLimpio = usuario.replace(/[^0-9kK]/gi, '');
    const env = {
        ...process.env,
        BANCO_RUT: rutLimpio.slice(0, -1),
        BANCO_DV: rutLimpio.slice(-1),
        BANCO_PASS: clave,
        // El número de la cuenta: con él el robot va directo a la cartola.
        BANCO_CUENTA_NUM: String(cuenta.numero_cuenta || '').replace(/[^0-9]/g, ''),
        BANCO_MESES: String(meses ?? mesesQueFaltan(cuenta.hasta)),
        // 'historica': folio por folio desde `desde` (o la última cartola cargada).
        BANCO_MODO: modo || '',
        BANCO_DESDE: desde || cuenta.hasta || '',
        // Hasta dónde llegan las cartolas CERRADAS que ya tenemos: si el banco
        // cerró otra, el robot la trae en la misma entrada.
        BANCO_OFICIAL_HASTA: cuenta.oficial_hasta || '',
    };
    console.log(`🤖 [BANCOS] Robot BCI para la cuenta ${cuenta.id}`);
    // 4 minutos para entrar y leer el mes en curso más 1 por mes pedido: los 5 fijos de antes no
    // alcanzaban para traer un año entero (30-11-2026).
    // Cada paso tiene su propio límite dentro del robot (21-12-2026); este es el
    // último freno, y queda por encima de la suma para que alcance a cerrar.
    const minutos = 6 + Number(env.BANCO_MESES) + Math.ceil((Number(env.BANCO_VER_SEGUNDOS) || 0) / 60);
    const { stdout, stderr } = await execPromise(`node "${RUTA_ROBOT}"`, { env, maxBuffer: 1024 * 1024 * 10, timeout: minutos * 60 * 1000 });
    console.log(stdout);
    if (stderr && !stderr.includes('Debugger attached')) console.warn('⚠️ [BANCOS] Avisos del robot:', stderr);

    const leido = JSON.parse(await fs.readFile(RUTA_JSON_ROBOT, 'utf8').catch(() => '{}'));
    // El robot escribe { error } cuando algo falla (clave mala, banco caído).
    // Antes eso se leía como si fuera un mes y la sincronización moría con un
    // 500 sin explicación.
    if (leido && typeof leido.error === 'string') {
        // Solo la marca del robot cuenta como rechazo (04-12-2026): «No se pudo
        // escribir el RUT» también decía «rechazó el ingreso», y ahora ese texto
        // detiene la descarga automática.
        throw new ErrorRobot(/CLAVE_RECHAZADA|Faltan credenciales/.test(leido.error)
            ? 'El banco rechazó el ingreso. Revisa el RUT y la clave guardados.'
            : `El banco no respondió al ${leido.paso || 'descargar la cartola'}. Intenta de nuevo en unos minutos.`);
    }
    let fechasMalas = 0;
    const aFilas = (movs, oficina = null) => {
        const filas = [];
        for (const m of movs) {
            if (!m.fecha || m.fecha.includes('Desde') || m.fecha.includes('AAAA')) continue;
            const [d, mon, a] = m.fecha.split('-');
            // Una fecha que el robot leyó mal tumbaba el INSERT de TODA la
            // sincronización (500). Se salta esa fila y se avisa.
            if (!esFechaValida(`${a}-${mon}-${d}`)) { fechasMalas++; continue; }
            filas.push({
                fecha: `${a}-${mon}-${d}`,
                oficina: oficina ?? (m.oficina || ''),
                descripcion: m.movimiento,
                documento: m.documento || '0',
                cargo: parseFloat(m.cargo) || 0,
                abono: parseFloat(m.abono) || 0,
                saldo: parseFloat(m.saldo) || 0,
            });
        }
        return filas;
    };
    const filas = Object.values(leido || {}).filter(Array.isArray).flatMap((movs) => aFilas(movs));
    const c = leido?.enCurso;
    const enCurso = c && Array.isArray(c.movimientos) ? { ...c, filas: aFilas(c.movimientos, EN_LINEA) } : null;
    return { filas, enCurso, fechasMalas };
};

// Guarda filas de cartola en la cuenta, sin repetir las que ya estaban y
// completando las «En línea». `cierre`: ver fusionarCartola.
export const guardarEnCuenta = async (cuenta, filas, { cierre = null } = {}) => {
    const existentes = await movimientosExistentes(cuenta.id);
    const candidatos = filas.map((m) => ({
        ...m,
        empresa_id: cuenta.empresa_id,
        cuenta_id: cuenta.id,
        banco: cuenta.banco,
        numero_cuenta: cuenta.numero_cuenta,
    }));
    const cruce = fusionarCartola(existentes, candidatos, { cierre });
    const { duplicados, sobrantes } = cruce;
    // Un mes cerrado no cambia, ni por el robot ni por un Excel (05-12-2026).
    const cerrados = await periodosCerrados(cuenta.id);
    const abierto = (m) => !cerrados.has(m.fecha.slice(0, 7));
    const nuevos = cruce.nuevos.filter(abierto);
    const cambios = cruce.cambios.filter(abierto);
    if (nuevos.length || cambios.length) await guardarMovimientos(nuevos, cambios);
    return { nuevos: nuevos.length, actualizados: cambios.length, duplicados: duplicados + cambios.length, sobrantes: sobrantes.length };
};

const anotarResultado = (cuentaId, texto) => pool.query(
    'UPDATE cuenta_bancaria SET ultima_sincronizacion = now(), ultimo_resultado = $2, updated_at = now() WHERE id = $1',
    [cuentaId, String(texto).slice(0, 300)]).catch(() => {});

class ErrorOcupado extends Error {}

// LA SINCRONIZACIÓN SIN PETICIÓN · 30-11-2026
// El núcleo de lo que hace el botón, para que lo usen también la descarga
// automática del día 1 (utils/sincronizacionBanco.js) y el script de consola
// (scripts/sincronizar_banco.mjs). Lanza ErrorOcupado si ya hay un robot
// corriendo y ErrorRobot si el banco falla; el resultado queda anotado en la
// cuenta en ambos casos.
//   `meses`: cuántos meses pedir (por defecto, desde la última cartola cargada).
export const sincronizarCuentaConRobot = async (cuenta, credenciales, { meses = null, origen = 'Robot', modo = null, desde = null } = {}) => {
    if (robotBancoOcupado) throw new ErrorOcupado('Ya hay una sincronización bancaria en curso. Espera a que termine.');
    robotBancoOcupado = true;
    try {
        // La última fecha cargada en la cuenta, para saber cuántos meses pedir.
        const { rows: [u] } = await pool.query(
            `SELECT to_char(max(fecha), 'YYYY-MM-DD') AS hasta,
                    to_char(max(fecha) FILTER (WHERE oficina IS DISTINCT FROM $2), 'YYYY-MM-DD') AS oficial_hasta
               FROM movimientos_bancarios WHERE cuenta_id = $1`, [cuenta.id, EN_LINEA]);
        cuenta = { ...cuenta, hasta: u?.hasta || null, oficial_hasta: u?.oficial_hasta || null };
        const { filas, enCurso, fechasMalas } = await ejecutarRobotBci(cuenta, credenciales, { meses, modo, desde });
        if (!filas.length && !enCurso?.filas.length) {
            await anotarResultado(cuenta.id, `${origen}: el banco no mostró movimientos nuevos.`);
            return { nuevos: 0, duplicados: 0, fechasMalas: 0, leidos: 0, message: 'Sincronización terminada: el banco no mostró movimientos.' };
        }
        // Primero la cartola cerrada (deja definitivas las filas «En línea» de su
        // período) y después lo que va del período en curso.
        const suma = { nuevos: 0, actualizados: 0, duplicados: 0, sobrantes: 0 };
        const anotar = (r) => { for (const k of Object.keys(suma)) suma[k] += r[k]; };
        if (filas.length) anotar(await guardarEnCuenta(cuenta, filas));
        if (enCurso?.filas.length) anotar(await guardarEnCuenta(cuenta, enCurso.filas, { cierre: enCurso.cierre }));
        const { nuevos, duplicados } = suma;
        const fechas = [...filas, ...(enCurso?.filas || [])].map((f) => f.fecha).sort();
        const dma = (f) => f.split('-').reverse().join('-');
        const texto = `${origen}: ${nuevos} nuevo(s), ${duplicados} ya estaban (${dma(fechas[0])} al ${dma(fechas.at(-1))}).`
            + (modo || enCurso ? '' : ' El período en curso no cargó en el banco.')
            + (enCurso && !enCurso.cuadra ? ' No cuadra con el saldo del banco.' : '')
            + (suma.sobrantes ? ` ${suma.sobrantes} que el banco ya no muestra.` : '')
            + (fechasMalas ? ` ${fechasMalas} con fecha ilegible.` : '');
        await anotarResultado(cuenta.id, texto);
        return {
            nuevos, duplicados, fechasMalas, leidos: fechas.length, ...await despuesDeSincronizar(cuenta), desde: fechas[0], hasta: fechas.at(-1),
            message: `Sincronización exitosa. Se guardaron ${nuevos} nuevos y se ignoraron ${duplicados} repetidos.`
                + (modo || enCurso ? '' : ' El banco no mostró el período en curso: prueba de nuevo en unos minutos.')
                + (fechasMalas ? ` ${fechasMalas} fila(s) con fecha ilegible no se guardaron.` : ''),
        };
    } catch (error) {
        const mensaje = error instanceof ErrorRobot ? error.message
            : error?.killed || error?.signal ? 'El banco no respondió y el robot se cortó por tiempo. Intenta de nuevo en unos minutos.'
                : 'El robot del banco no pudo partir. Avisa a soporte.';
        console.error('❌ [BANCOS] Sincronización:', error);
        await anotarResultado(cuenta.id, `Error: ${mensaje}`);
        throw error instanceof ErrorRobot ? error : new ErrorRobot(mensaje);
    } finally {
        await fs.unlink(RUTA_JSON_ROBOT).catch(() => {});
        robotBancoOcupado = false;
    }
};

// Las credenciales con las que entra la cuenta sin que nadie las escriba: la
// conexión guardada o, para la cuenta de la oficina, las del .env. null si no hay.
export const credencialesDeCuenta = async (cuenta) => {
    if (cuenta.usuario_encrypted && cuenta.clave_encrypted) {
        const usuario = decrypt(cuenta.usuario_encrypted);
        const clave = decrypt(cuenta.clave_encrypted);
        if (usuario && clave) return { usuario, clave };
    }
    if (await usaClaveDelEnv(cuenta)) return credencialesBancoDelEnv();
    return null;
};

// Sincroniza la cuenta con el robot. Usa la conexión guardada (o la del .env,
// si es la cuenta de la oficina) o las credenciales que vengan (y las guarda
// si se pide).
const sincronizarCuenta = async (req, res, cuenta) => {
    if (!bancoConRobot(cuenta.banco)) {
        return res.status(400).json({ message: `${nombreBanco(cuenta.banco)} no tiene sincronización automática: sube su cartola en Excel.` });
    }
    const cred = credencialesDe(req.body);
    if (cred.error) return res.status(400).json({ message: cred.error });
    const credenciales = cred.credenciales || await credencialesDeCuenta(cuenta);
    if (!credenciales) {
        return res.status(400).json({ codigo: 'SIN_CREDENCIALES', message: 'Esta cuenta no tiene la conexión guardada: ingresa el RUT y la clave.' });
    }
    if (robotBancoOcupado) {
        return res.status(409).json({ message: 'Ya hay una sincronización bancaria en curso. Espera a que termine.' });
    }
    try {
        // Guardar ANTES de correr: si el robot falla por el banco, la conexión
        // ya queda y no hay que volver a escribirla.
        if (cred.credenciales && req.body?.guardar !== false) {
            const cif = cifrarCredenciales(cred.credenciales);
            await pool.query(
                `UPDATE cuenta_bancaria SET usuario_encrypted = $2, clave_encrypted = $3, credenciales_at = now(), updated_at = now()
                  WHERE id = $1`, [cuenta.id, cif.u, cif.c]);
        }
        const r = await sincronizarCuentaConRobot(cuenta, credenciales);
        res.status(200).json({ nuevos: r.nuevos, duplicados: r.duplicados, message: r.message });
    } catch (error) {
        if (error.message === 'SIN_LLAVE') return res.status(500).json({ message: 'El servidor no tiene la llave de cifrado (ENCRYPTION_KEY).' });
        if (error instanceof ErrorOcupado) return res.status(409).json({ message: error.message });
        // Sin `detalle`: el mensaje de exec trae la salida del robot, que puede
        // incluir datos de la sesión bancaria. Queda en el registro.
        res.status(502).json({ message: error.message });
    }
};

export const sincronizarCuentaApi = async (req, res) => {
    try {
        const cuenta = await cuentaPermitida(req, req.params.id);
        if (!cuenta) return res.status(404).json({ message: 'La cuenta no existe.' });
        return await sincronizarCuenta(req, res, cuenta);
    } catch (error) {
        console.error('Error al sincronizar cuenta:', error);
        res.status(500).json({ message: 'No se pudo sincronizar la cuenta.' });
    }
};

// =============================================================================
// COMPATIBILIDAD: las rutas de antes (empresa + banco, sin cuenta)
// =============================================================================

// 1. VER BANCOS CONECTADOS: los bancos con cuenta activa en la empresa.
export const getConnectedBanks = async (req, res) => {
    try {
        const empresaId = limpiarEmpresa(req.query.empresaId);
        if (!empresaId) return res.status(200).json([]);
        const motivo = await puedeVerEmpresa(req, empresaId);
        if (motivo) return sinAcceso(res, motivo);
        const { rows } = await pool.query(
            'SELECT DISTINCT lower(banco) AS banco FROM cuenta_bancaria WHERE empresa_id = $1 AND activo', [empresaId]);
        return res.status(200).json(rows.map((r) => r.banco));
    } catch (error) {
        return res.status(500).json({ message: "Error al recuperar bancos conectados." });
    }
};

// 2. OBTENER MOVIMIENTOS (Modo Global solo para Admin, Clientes solo su empresa)
//    Con `cuentaId`, solo los de esa cuenta.
export const getMovimientosBancarios = async (req, res) => {
    try {
        const empresaId = limpiarEmpresa(req.query.empresaId);
        const esAdmin = req.user?.rol === 'Administrador';
        let filtro = null;   // [condición SQL, parámetro]

        if (req.query.cuentaId && req.query.cuentaId !== 'todas') {
            const cuenta = await cuentaPermitida(req, req.query.cuentaId);
            if (!cuenta) return res.status(404).json({ message: 'La cuenta no existe.' });
            filtro = ['cuenta_id = $1', cuenta.id];
        } else if (empresaId) {
            // Hay empresa seleccionada: filtramos por ella (aplica a admin y cliente).
            // Antes se confiaba en el id recibido; ahora se comprueba primero.
            const motivo = await puedeVerEmpresa(req, empresaId);
            if (motivo) return sinAcceso(res, motivo);
            filtro = ['empresa_id = $1', empresaId];
        } else if (esAdmin) {
            // El ADMIN sin empresa seleccionada ve la Bóveda "global", pero global
            // significa TODAS SUS empresas, no todas las del sistema: antes esta rama
            // iba sin filtro y le mostraba también los movimientos bancarios de otras
            // organizaciones.
            //
            // Y para quien empieza desde cero, "sus empresas" son las que tenga
            // asignadas, no las de toda la oficina.
            const ids = await empresasDeLaVista(req);
            if (ids.length === 0) return res.status(200).json([]);
            filtro = ['empresa_id = ANY($1::uuid[])', ids];
        } else {
            // 🔒 Un CLIENTE sin empresa NO puede ver datos globales del búnker
            return res.status(200).json([]);
        }

        const { rows: data } = await pool.query(
            `SELECT ${COLUMNAS_MOV} FROM movimientos_bancarios
              WHERE ${filtro[0]} ORDER BY fecha DESC, created_at DESC`, [filtro[1]]);
        res.status(200).json(data);
    } catch (error) {
        console.error("Error al obtener movimientos:", error);
        res.status(500).json({ message: "Error al recuperar movimientos." });
    }
};

// 3. CONECTAR ROBOT (BCI) a la empresa: va a la cuenta BCI de la empresa (la
//    crea si no existe) y queda guardada salvo que se pida lo contrario.
export const connectBank = async (req, res) => {
    try {
        const empresaId = limpiarEmpresa(req.query.empresaId);
        // Este endpoint ESCRIBE movimientos bancarios. Sin la comprobación, con el
        // id a mano se podía cargar una cartola en la cuenta de otra empresa.
        const motivoConn = await puedeVerEmpresa(req, empresaId);
        if (motivoConn) return sinAcceso(res, motivoConn);
        // SIN EMPRESA NO SE GUARDA · 03-10-2026
        // Con «Todas» (o sin empresa) los movimientos quedaban con empresa_id
        // NULL: la vista global los filtra por las empresas de la organización,
        // así que no se veían en ningún lado y no eran de nadie.
        if (!empresaId) {
            return res.status(400).json({ message: 'Selecciona la empresa dueña de la cuenta antes de conectar el banco.' });
        }
        const banco = String(req.body?.banco || 'BCI').toUpperCase();
        if (!bancoConRobot(banco)) {
            return res.status(400).json({ message: `${nombreBanco(banco)} no tiene sincronización automática: sube su cartola en Excel.` });
        }
        const cuenta = await cuentaDeEmpresaYBanco(req, empresaId, banco);
        return await sincronizarCuenta(req, res, cuenta);
    } catch (error) {
        console.error("❌ [ORQUESTADOR] Error en la ejecución:", error);
        res.status(500).json({ message: "Falló la ejecución del script externo." });
    }
};

// 4. SUBIR CARTOLA (Excel ya leído en el navegador). Con `cuentaId` va a esa
//    cuenta; sin él, a la cuenta del banco indicado de la empresa.
export const uploadCartola = async (req, res) => {
    try {
        const { movimientos } = req.body;
        const cuentaId = req.query.cuentaId || req.body.cuentaId;
        let cuenta = null;

        if (cuentaId) {
            cuenta = await cuentaPermitida(req, cuentaId);
            if (!cuenta) return res.status(404).json({ message: 'La cuenta no existe.' });
        } else {
            const empresaId = limpiarEmpresa(req.query.empresaId || req.body.empresaId);
            // Igual que al conectar el banco: esto ESCRIBE movimientos, así que la
            // empresa se comprueba antes de tocar nada.
            const motivoCartola = await puedeVerEmpresa(req, empresaId);
            if (motivoCartola) return sinAcceso(res, motivoCartola);
            // Igual que al conectar: sin empresa los movimientos quedaban huérfanos.
            if (!empresaId) {
                return res.status(400).json({ message: 'Selecciona la empresa dueña de la cuenta antes de subir la cartola.' });
            }
            if (!Array.isArray(movimientos) || movimientos.length === 0) {
                return res.status(400).json({ message: "No se detectaron movimientos válidos." });
            }
            cuenta = await cuentaDeEmpresaYBanco(req, empresaId, movimientos[0]?.banco || 'BCI');
        }

        if (!Array.isArray(movimientos) || movimientos.length === 0) {
            return res.status(400).json({ message: "No se detectaron movimientos válidos." });
        }
        // Una sola fila con fecha imposible tumbaba el INSERT de toda la cartola
        // con un 500. Se avisa cuáles son en vez de perder el archivo entero.
        const malas = movimientos
            .map((m, i) => (esFechaValida(String(m?.fecha ?? '')) ? null : i + 1))
            .filter(Boolean);
        if (malas.length) {
            return res.status(400).json({
                message: `Hay ${malas.length} fila(s) con fecha inválida (filas ${malas.slice(0, 10).join(', ')}${malas.length > 10 ? '…' : ''}). Se esperaba AAAA-MM-DD.`,
            });
        }
        // MONTOS QUE NO SON MONTOS · 03-10-2026
        // `parseFloat(x) || 0` convertía en 0 lo ilegible (la fila se guardaba
        // como un movimiento de $0) y aceptaba cargos negativos e Infinity.
        if (movimientos.length > MAX_FILAS_CARTOLA) {
            return res.status(400).json({ message: `La cartola trae ${movimientos.length} filas; el máximo por carga es ${MAX_FILAS_CARTOLA}.` });
        }
        const montosMalos = movimientos
            .map((m, i) => (montoValido(m?.cargo) && montoValido(m?.abono) && montoValido(m?.saldo, { permiteNegativo: true }) ? null : i + 1))
            .filter(Boolean);
        if (montosMalos.length) {
            return res.status(400).json({
                message: `Hay ${montosMalos.length} fila(s) con montos inválidos (filas ${montosMalos.slice(0, 10).join(', ')}${montosMalos.length > 10 ? '…' : ''}).`,
            });
        }

        const filas = movimientos.map(m => ({
            fecha: m.fecha,
            oficina: String(m.oficina || '').slice(0, 100),
            descripcion: String(m.descripcion || 'Sin descripción').slice(0, 500),
            documento: String(m.documento || '0').slice(0, 50),
            cargo: Number(m.cargo) || 0,
            abono: Number(m.abono) || 0,
            saldo: Number(m.saldo) || 0,
        }));
        const { nuevos, duplicados } = await guardarEnCuenta(cuenta, filas);
        await anotarResultado(cuenta.id, `Cartola Excel: ${nuevos} nuevo(s), ${duplicados} ya estaban.`);

        res.status(201).json({
            nuevos, duplicados, cuentaId: cuenta.id,
            message: `Cartola analizada. Se guardaron ${nuevos} nuevos y se ignoraron ${duplicados} repetidos.`,
        });
    } catch (error) {
        console.error("\n❌ [BACKEND] ERROR FATAL AL GUARDAR EN BD:", error);
        // El detalle ya quedó en el registro de arriba; al navegador no va
        // (es el texto de un error de la base).
        res.status(500).json({ message: "Error interno al guardar en BD." });
    }
};
