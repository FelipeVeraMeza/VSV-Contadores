import { pool } from '../database/db.js';
import { empresasDeLaOrganizacion, empresaPermitida, empresasVisibles, veSoloAsignadas } from '../utils/scope.js';
// Nuevas herramientas de Node.js nativas para ejecutar el script
import { exec } from 'child_process';
import util from 'util';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { validateRut } from '../lib/rut.js';
import { esFechaValida } from '../lib/hoyChile.js';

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
const COLUMNAS_MOV = `id, empresa_id, banco, numero_cuenta, to_char(fecha, 'YYYY-MM-DD') AS fecha,
    oficina, descripcion, documento, cargo::float8 AS cargo, abono::float8 AS abono,
    saldo::float8 AS saldo, created_at, estado`;

// Movimientos ya guardados de una empresa (o de la bóveda global si es null),
// para descartar los repetidos antes de insertar.
const movimientosExistentes = async (empresaId) => (await pool.query(
    `SELECT to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion,
            cargo::float8 AS cargo, abono::float8 AS abono, saldo::float8 AS saldo
       FROM movimientos_bancarios
      WHERE empresa_id IS NOT DISTINCT FROM $1::uuid`, [empresaId || null])).rows;

// Inserta en tandas: una cartola puede traer cientos de filas y Postgres admite
// hasta 65.535 parámetros por consulta.
//
// TODA LA CARTOLA O NADA · 03-10-2026
// Las tandas iban sueltas: si la segunda fallaba, la primera ya estaba guardada
// y la pantalla decía «error». Al reintentar, el anti-duplicados descartaba las
// de la primera tanda y la cartola quedaba bien… pero solo si alguien
// reintentaba; si no, quedaba media. Ahora es una transacción.
const insertarMovimientos = async (filas) => {
    const CAMPOS = ['empresa_id', 'banco', 'fecha', 'oficina', 'descripcion', 'documento', 'cargo', 'abono', 'saldo'];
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
        await client.query('COMMIT');
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
};

// LA HUELLA DE UN MOVIMIENTO, para el anti-duplicados. Antes cada fila nueva se
// comparaba contra TODAS las guardadas (filas × existentes) y dos filas iguales
// dentro del mismo archivo entraban las dos. Con un Set es una búsqueda por fila,
// y cada fila aceptada pasa a ser «existente» para las siguientes.
const huella = (m) => [m.fecha, m.descripcion, Number(m.cargo) || 0, Number(m.abono) || 0, Number(m.saldo) || 0].join('|');
const separarNuevos = (existentes, candidatos) => {
    const vistas = new Set(existentes.map(huella));
    const nuevos = [];
    let duplicados = 0;
    for (const m of candidatos) {
        const h = huella(m);
        if (vistas.has(h)) { duplicados++; continue; }
        vistas.add(h);
        nuevos.push(m);
    }
    return { nuevos, duplicados };
};

// Un monto de cartola: número finito y no negativo (cargo y abono van en
// columnas separadas, el signo lo da la columna). El saldo sí puede ser negativo
// (cuenta sobregirada).
const montoValido = (v, { permiteNegativo = false } = {}) => {
    if (v === undefined || v === null || v === '') return true;
    const n = Number(v);
    return Number.isFinite(n) && (permiteNegativo || n >= 0);
};
const MAX_FILAS_CARTOLA = 20000;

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

// 1. VER BANCOS CONECTADOS
export const getConnectedBanks = async (req, res) => {
    try {
        const { empresaId } = req.query;
        if (!empresaId) return res.status(200).json([]);
        const motivo = await puedeVerEmpresa(req, empresaId);
        if (motivo) return sinAcceso(res, motivo);

        const { rows: data } = await pool.query(
            'SELECT banco FROM movimientos_bancarios WHERE empresa_id = $1 LIMIT 1', [empresaId]);

        const bancosConectados = data && data.length > 0 ? ['bci'] : [];
        return res.status(200).json(bancosConectados);
    } catch (error) {
        return res.status(500).json({ message: "Error al recuperar bancos conectados." });
    }
};

// 2. OBTENER MOVIMIENTOS (Modo Global solo para Admin, Clientes solo su empresa)
export const getMovimientosBancarios = async (req, res) => {
    try {
        let { empresaId } = req.query;
        const esAdmin = req.user?.rol === 'Administrador';
        let filtro = null;   // [condición SQL, parámetro]

        const empresaValida = empresaId && empresaId !== 'undefined' && empresaId !== 'null' && empresaId !== '' && empresaId !== 'ALL';

        if (empresaValida) {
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
            const visibles = await empresasVisibles(req);
            const idsDeMiOrganizacion = visibles ?? await empresasDeLaOrganizacion(req);
            if (idsDeMiOrganizacion.length === 0) {
                // Organización sin empresas (un tenant nuevo): no hay nada que mostrar.
                return res.status(200).json([]);
            }
            console.log(`📊 Vista global/admin: ${idsDeMiOrganizacion.length} empresas de la organización.`);
            filtro = ['empresa_id = ANY($1::uuid[])', idsDeMiOrganizacion];
        } else {
            // 🔒 Un CLIENTE sin empresa NO puede ver datos globales del búnker
            console.log("🔒 Cliente sin empresa seleccionada: devolviendo espacio vacío.");
            return res.status(200).json([]);
        }

        const { rows: data } = await pool.query(
            `SELECT ${COLUMNAS_MOV} FROM movimientos_bancarios
              WHERE ${filtro[0]} ORDER BY fecha DESC`, [filtro[1]]);

        console.log(`[BACKEND] Devolviendo ${data.length} movimientos al Frontend.`);
        res.status(200).json(data);
    } catch (error) {
        console.error("Error al obtener movimientos:", error);
        res.status(500).json({ message: "Error al recuperar movimientos." });
    }
};
// 3. CONECTAR ROBOT (BCI)
//
// UN ROBOT A LA VEZ · 02-10-2026
// El robot escribe siempre el MISMO archivo (cartolas_bci.json). Dos conexiones
// a la vez —dos empresas— se pisaban el archivo y la cartola de una podía
// terminar guardada en la otra. Y si una corrida fallaba después de escribirlo,
// el archivo quedaba ahí y la siguiente (de otra empresa) lo leía como propio.
let robotBancoOcupado = false;

export const connectBank = async (req, res) => {
    if (robotBancoOcupado) {
        return res.status(409).json({ message: 'Ya hay una sincronización bancaria en curso. Espera a que termine.' });
    }
    robotBancoOcupado = true;
    const jsonResultPath = path.resolve(__dirname, '../components/bancos/scripts/cartolas_bci.json');
    try {
        let { empresaId } = req.query;
        const { banco, rut, clave } = req.body;

        // Limpiamos el ID para aceptar el Modo Global (Admin)
        if (empresaId === 'null' || empresaId === 'undefined' || empresaId === '' || empresaId === 'ALL') {
            empresaId = null;
        }
        // Este endpoint ESCRIBE movimientos bancarios. Sin la comprobación, con el
        // id a mano se podía cargar una cartola en la cuenta de otra empresa.
        const motivoConn = await puedeVerEmpresa(req, empresaId);
        if (motivoConn) return sinAcceso(res, motivoConn);
        // SIN EMPRESA NO SE GUARDA · 03-10-2026
        // Con «Todas» (o sin empresa) los movimientos quedaban con empresa_id
        // NULL: la vista global los filtra por las empresas de la organización,
        // así que no se veían en ningún lado y no eran de nadie.
        if (!empresaId || empresaId === 'ALL') {
            return res.status(400).json({ message: 'Selecciona la empresa dueña de la cuenta antes de conectar el banco.' });
        }

        console.log(`\n🤖 [ORQUESTADOR] Preparando ejecución de script para: ${banco || 'BCI'}`);

        if (!rut || !clave) {
            return res.status(400).json({ message: "Se requieren credenciales (RUT y Clave) para iniciar el robot." });
        }
        if (typeof rut !== 'string' || !validateRut(rut)) {
            return res.status(400).json({ message: 'El RUT no es válido.' });
        }

        // ==========================================
        // FASE 1: PREPARAR Y EJECUTAR EL INDEX.MJS
        // ==========================================
        // Nota: Corregí "scrpits" a "scripts" en la ruta, cámbialo si tu carpeta realmente tiene el typo
        const scriptPath = path.resolve(__dirname, '../components/bancos/scripts/index.mjs');
        // Lo que haya quedado de una corrida anterior no es de esta empresa.
        await fs.unlink(jsonResultPath).catch(() => {});

        // Separamos el RUT y el DV para inyectarlos (ej: 12345678-9)
        const rutLimpio = rut.replace(/[^0-9kK]/gi, '');
        const rutCuerpo = rutLimpio.slice(0, -1);
        const rutDv = rutLimpio.slice(-1);

        // Creamos un entorno temporal con las credenciales de la web
        const envTemporal = {
            ...process.env,
            BANCO_RUT: rutCuerpo,
            BANCO_DV: rutDv,
            BANCO_PASS: clave
        };

        console.log(`🚀 [ORQUESTADOR] Disparando comando: node ${scriptPath}`);
        
        // Ejecutamos tu script como si lo escribieras en la terminal
        // maxBuffer aumentado por si el robot imprime muchos logs
        const { stdout, stderr } = await execPromise(`node "${scriptPath}"`, { 
            env: envTemporal,
            maxBuffer: 1024 * 1024 * 10 
        });

        console.log("--- 📜 LOGS DEL SCRIPT INDEX.MJS ---");
        console.log(stdout);

        if (stderr && !stderr.includes('Debugger attached')) {
            console.warn("--- ⚠️ ADVERTENCIAS DEL SCRIPT ---", stderr);
        }

        // ==========================================
        // FASE 2: LEER EL JSON GENERADO
        // ==========================================
        console.log("📂 [ORQUESTADOR] Leyendo JSON resultante...");
        const dataArchivo = await fs.readFile(jsonResultPath, 'utf8');
        const movimientosPorMes = JSON.parse(dataArchivo);

        const batch = [];
        let totalExtraidos = 0;
        let fechasMalas = 0;

        for (const mes in movimientosPorMes) {
            movimientosPorMes[mes].forEach(m => {
                if (m.fecha && !m.fecha.includes("Desde") && !m.fecha.includes("AAAA")) {
                    const [d, mon, a] = m.fecha.split('-');
                    // Una fecha que el robot leyó mal tumbaba el INSERT de TODA
                    // la sincronización (500). Se salta esa fila y se avisa.
                    if (!esFechaValida(`${a}-${mon}-${d}`)) { fechasMalas++; return; }
                    batch.push({
                        empresa_id: empresaId,
                        banco: (banco || 'BCI').toUpperCase(), 
                        fecha: `${a}-${mon}-${d}`,
                        oficina: m.oficina || '',
                        descripcion: m.movimiento,
                        documento: m.documento || '0',
                        cargo: parseFloat(m.cargo) || 0,
                        abono: parseFloat(m.abono) || 0,
                        saldo: parseFloat(m.saldo) || 0
                    });
                    totalExtraidos++;
                }
            });
        }

        if (totalExtraidos === 0) {
             return res.status(200).json({ message: "Robot finalizó, pero no encontró movimientos." });
        }

        // ==========================================
        // FASE 3: FILTRO ANTI-DUPLICADOS Y SUBIDA
        // ==========================================
        console.log(`🔍 [ORQUESTADOR] Filtrando duplicados...`);
        const existentes = await movimientosExistentes(empresaId);
        const { nuevos: movimientosNuevos, duplicados: duplicadosEncontrados } = separarNuevos(existentes, batch);

        if (movimientosNuevos.length > 0) await insertarMovimientos(movimientosNuevos);

        // Limpieza: Borramos el archivo JSON para no dejar basura
        await fs.unlink(jsonResultPath).catch(() => {});

        console.log(`✅ [ORQUESTADOR] Proceso completado. Nuevos: ${movimientosNuevos.length} | Repetidos: ${duplicadosEncontrados}`);
        res.status(200).json({
            message: `Sincronización exitosa. Se guardaron ${movimientosNuevos.length} nuevos y se ignoraron ${duplicadosEncontrados} repetidos.`
                + (fechasMalas ? ` ${fechasMalas} fila(s) con fecha ilegible no se guardaron.` : ''),
        });
        
    } catch (error) {
        console.error("❌ [ORQUESTADOR] Error en la ejecución:", error);
        // Sin `detalle`: el mensaje de exec trae la salida del robot, que puede
        // incluir datos de la sesión bancaria. Queda en el registro de arriba.
        res.status(500).json({ message: "Falló la ejecución del script externo." });
    } finally {
        await fs.unlink(jsonResultPath).catch(() => {});
        robotBancoOcupado = false;
    }
};
export const uploadCartola = async (req, res) => {
    try {
        let empresaId = req.query.empresaId || req.body.empresaId;
        const { movimientos } = req.body;

        if (empresaId === 'null' || empresaId === 'undefined' || empresaId === '' || empresaId === 'ALL') {
            empresaId = null;
        }

        // Igual que al conectar el banco: esto ESCRIBE movimientos, así que la
        // empresa se comprueba antes de tocar nada.
        const motivoCartola = await puedeVerEmpresa(req, empresaId);
        if (motivoCartola) return sinAcceso(res, motivoCartola);
        // Igual que al conectar: sin empresa los movimientos quedaban huérfanos.
        if (!empresaId || empresaId === 'ALL') {
            return res.status(400).json({ message: 'Selecciona la empresa dueña de la cuenta antes de subir la cartola.' });
        }

        console.log("\n📥 [BACKEND] === RECIBIENDO PETICIÓN DE EXCEL ===");
        console.log("🏢 Empresa ID:", empresaId ? empresaId : "NULL (Modo Global)");
        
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

        // 1. OBTENER MOVIMIENTOS YA EXISTENTES EN LA BASE DE DATOS
        console.log("🔍 Consultando base de datos para buscar posibles repetidos...");
        const existentes = await movimientosExistentes(empresaId);

        // 2. FILTRO INTELIGENTE: Separar Nuevos de Duplicados
        const candidatos = movimientos.map(m => ({
            empresa_id: empresaId,
            banco: String(m.banco || 'BCI').slice(0, 50),
            fecha: m.fecha,
            oficina: String(m.oficina || '').slice(0, 100),
            descripcion: String(m.descripcion || 'Sin descripción').slice(0, 500),
            documento: String(m.documento || '0').slice(0, 50),
            cargo: Number(m.cargo) || 0,
            abono: Number(m.abono) || 0,
            saldo: Number(m.saldo) || 0,
        }));
        const { nuevos: movimientosNuevos, duplicados: duplicadosEncontrados } = separarNuevos(existentes, candidatos);

        console.log(`📊 Resumen del Excel: ${movimientos.length} filas leídas.`);
        console.log(`⚠️  Repetidos bloqueados: ${duplicadosEncontrados}`);
        console.log(`🚀 Nuevos a inyectar: ${movimientosNuevos.length}`);

        // 3. GUARDAR SÓLO LOS NUEVOS
        if (movimientosNuevos.length > 0) {
            await insertarMovimientos(movimientosNuevos);
            console.log("✅ [BACKEND] ¡Inyección exitosa!");
        } else {
            console.log("✅ [BACKEND] No hubo nada que subir, todos los datos ya existían.");
        }

        // Devolvemos el mensaje dinámico al Frontend
        res.status(201).json({ 
            message: `Cartola analizada. Se guardaron ${movimientosNuevos.length} nuevos y se ignoraron ${duplicadosEncontrados} repetidos.` 
        });

    } catch (error) {
        console.error("\n❌ [BACKEND] ERROR FATAL AL GUARDAR EN BD:");
        console.error("Detalle del error:", error);
        // El detalle ya quedó en el registro de arriba; al navegador no va
        // (es el texto de un error de la base).
        res.status(500).json({ message: "Error interno al guardar en BD." });
    }
};