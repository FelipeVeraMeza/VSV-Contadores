import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
// Las credenciales (BANCO_RUT, BANCO_DV, BANCO_PASS) las inyecta el orquestador
// (bancos.controllers.js → ejecutarRobotBci) en la memoria del proceso.
import { iniciarNavegador, loginBCI, extraerPeriodoAnteriorBCI, extraerHistoricaBCI, cerrarSesionBCI } from './bci_scraper.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUTA_JSON = path.join(__dirname, 'cartolas_bci.json');
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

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
        browser = await iniciarNavegador();
        page = await browser.newPage();
        await loginBCI(page, `${rut}${dv}`, clave);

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

        const { periodo, movimientos } = await extraerPeriodoAnteriorBCI(page, { verSegundos, cuenta: process.env.BANCO_CUENTA_NUM });
        const datos = movimientos.length ? { [periodo || 'Período anterior']: movimientos } : {};
        await fs.writeFile(RUTA_JSON, JSON.stringify(datos, null, 4), 'utf-8');
        console.log(`\n📊 EXTRACCIÓN FINALIZADA: ${movimientos.length} movimientos (${periodo || 'sin período'}).`);

        if (verSegundos > 0) {
            console.log(`[👀] El navegador queda abierto ${verSegundos} s más para revisarlo.`);
            await pausa(verSegundos * 1000);
        }
    } catch (error) {
        console.error('\n❌ ERROR CRÍTICO EN EL PROCESO:', error.message);
        await fs.writeFile(RUTA_JSON, JSON.stringify({ error: error.message }), 'utf-8');
    } finally {
        if (page && !page.isClosed()) await cerrarSesionBCI(page);
        if (browser) {
            console.log('🛑 Apagando el motor del navegador...');
            await browser.close();
        }
    }
}

main();
