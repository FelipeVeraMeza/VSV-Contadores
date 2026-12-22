import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
// Las credenciales (BANCO_RUT, BANCO_DV, BANCO_PASS) las inyecta el orquestador
// (bancos.controllers.js → ejecutarRobotBci) en la memoria del proceso.
import {
    iniciarNavegador, loginBCI, esperarIngresoBCI, numeroCuentaBciExpress, extraerEnCursoBCI,
    extraerPeriodoAnteriorBCI, extraerHistoricaBCI, cerrarSesionBCI,
} from './bci_scraper.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUTA_JSON = path.join(__dirname, 'cartolas_bci.json');
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

// CADA PASO CON SU LÍMITE Y SU NOMBRE · 21-12-2026
// El 20-12 se quedó pegado hasta que lo mataron a los 5 minutos y nadie supo
// dónde. Ahora, si un paso se pasa de su tiempo, el error dice cuál fue y el
// robot alcanza a cerrar la sesión del banco (si no, queda abierta).
let pasoActual = 'abrir el navegador';
const paso = (nombre, segundos, tarea) => {
    pasoActual = nombre;
    let reloj;
    return Promise.race([
        tarea,
        new Promise((_, mal) => { reloj = setTimeout(() => mal(new Error(`tardó más de ${segundos} segundos`)), segundos * 1000); }),
    ]).finally(() => clearTimeout(reloj));
};

// BCIEXPRESS · 30-11-2026
// El portal cambió y «Movimientos Históricos» ya no existe. Ahora se lee la
// «Cartola Período Anterior»: la última cartola cerrada, con el nombre de quien
// transfiere en cada abono. El JSON sale con la misma forma de siempre
// ({ periodo: [movimientos] }) para que el orquestador no cambie.
//
// BANCO_VER_SEGUNDOS=N (modo en vivo): recorre la cartola en pantalla y deja el
// navegador abierto N segundos antes de cerrar sesión.
async function main() {
    const rut = process.env.BANCO_RUT;
    const dv = process.env.BANCO_DV;
    const clave = process.env.BANCO_PASS;
    const verSegundos = Number(process.env.BANCO_VER_SEGUNDOS) || 0;
    if (!rut || !clave) {
        console.error('❌ ERROR: Faltan credenciales (BANCO_RUT o BANCO_PASS).');
        process.exit(1);
    }

    let browser;
    let page;
    try {
        console.log('\n=======================================================');
        console.log('🏦 INICIANDO EXTRACCIÓN DE CARTOLA BCI (BCIExpress)');
        console.log('=======================================================');
        browser = await paso('abrir el navegador', 40, iniciarNavegador());
        page = await browser.newPage();
        await paso('ingresar al banco', 130, loginBCI(page, `${rut}${dv}`, clave));

        // BANCO_MODO=historica (30-11-2026): folio por folio desde la Cartola
        // Histórica, todos los cerrados después de BANCO_DESDE ('AAAA-MM-DD'),
        // año por año hasta el actual. Cada consulta cuesta 0,025 UF.
        if (process.env.BANCO_MODO === 'historica') {
            const cuenta = String(process.env.BANCO_CUENTA_NUM || '').replace(/[^0-9]/g, '');
            if (!cuenta) throw new Error('Falta el número de cuenta (BANCO_CUENTA_NUM) para la Cartola Histórica.');
            const desde = process.env.BANCO_DESDE || null;
            await pausa(6000);                                   // que el banco cargue la empresa
            page = (await browser.pages()).filter((p) => !p.isClosed()).at(-1) || page;
            const anioActual = new Date().getFullYear();
            const anioInicial = desde ? Number(desde.slice(0, 4)) : anioActual;
            const datos = {};
            let total = 0;
            for (let anio = anioInicial; anio <= anioActual; anio++) {
                const folios = await extraerHistoricaBCI(page, { cuenta, anio, desde, verSegundos });
                for (const f of folios) {
                    if (!f.movimientos.length) continue;
                    datos[`Folio ${f.folio} · ${f.periodo || f.fecha}`] = f.movimientos;
                    total += f.movimientos.length;
                }
            }
            await fs.writeFile(RUTA_JSON, JSON.stringify(datos, null, 4), 'utf-8');
            console.log(`\n📊 EXTRACCIÓN FINALIZADA: ${total} movimientos en ${Object.keys(datos).length} cartola(s).`);
            return;
        }

        // 04-12-2026 · UN SOLO INGRESO, DOS PANTALLAS
        // 1. «Movimientos desde Última Cartola»: lo del mes en curso, hasta hoy.
        // 2. «Cartola Período Anterior»: solo si el banco cerró una cartola que
        //    todavía no tenemos (BANCO_OFICIAL_HASTA) o si la primera no cargó.
        page = await paso('esperar que el banco cargue la empresa', 45, esperarIngresoBCI(page));
        const cuenta = String(process.env.BANCO_CUENTA_NUM || '').replace(/[^0-9]/g, '') || await paso('buscar la cuenta', 60, numeroCuentaBciExpress(page));
        const enCurso = await paso('leer los movimientos del mes', 115, extraerEnCursoBCI(page, cuenta)).catch((e) => { console.log(`[!] En curso: ${e.message}`); return null; });
        const datos = {};
        const oficialHasta = process.env.BANCO_OFICIAL_HASTA || '';
        if (!enCurso || enCurso.cierre > oficialHasta) {
            const { periodo, movimientos } = await paso('leer la cartola anterior', 150 + verSegundos, extraerPeriodoAnteriorBCI(page, { verSegundos, cuenta }));
            if (movimientos.length) datos[periodo || 'Período anterior'] = movimientos;
        }
        if (!enCurso && !Object.keys(datos).length) throw new Error('El banco no mostró ninguna de las dos pantallas de movimientos.');
        const total = Object.values(datos).reduce((n, m) => n + m.length, 0) + (enCurso?.movimientos.length || 0);
        await fs.writeFile(RUTA_JSON, JSON.stringify({ ...datos, enCurso }, null, 4), 'utf-8');
        console.log(`\n📊 EXTRACCIÓN FINALIZADA: ${total} movimientos (${enCurso?.movimientos.length || 0} del período en curso).`);

        if (verSegundos > 0) {
            console.log(`[👀] El navegador queda abierto ${verSegundos} s más para revisarlo.`);
            await pausa(verSegundos * 1000);
        }
    } catch (error) {
        console.error('\n❌ ERROR CRÍTICO EN EL PROCESO:', error.message);
        await fs.writeFile(RUTA_JSON, JSON.stringify({ error: error.message, paso: pasoActual }), 'utf-8');
    } finally {
        // Cerrar tampoco puede quedarse pegado: lo leído ya está guardado.
        const fallado = pasoActual;
        if (page && !page.isClosed()) await paso('cerrar la sesión', 10, cerrarSesionBCI(page)).catch(() => {});
        if (browser) {
            console.log('🛑 Apagando el motor del navegador...');
            await paso('apagar el navegador', 10, browser.close()).catch(() => { try { browser.process()?.kill('SIGKILL'); } catch { /* ya estaba */ } });
        }
        pasoActual = fallado;
    }
}

// Sin esto, un paso que se abandonó por tiempo dejaría el proceso vivo.
main().finally(() => process.exit(process.exitCode || 0));
