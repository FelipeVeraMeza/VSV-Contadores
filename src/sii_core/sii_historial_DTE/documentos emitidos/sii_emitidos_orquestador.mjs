import puppeteer from 'puppeteer';
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// IMPORTACIONES EXTERNAS
import { iniciarSesion, cerrarSesion } from '../documentos recibidos/sii_operaciones.js';
import { fechaLimiteSii, describirRango } from '../../rangoSincronizacion.mjs';

// CONFIGURACIÓN DE RUTAS
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rutaArchivoJSON_Emitidos = path.join(__dirname, 'folios_documentos_emitidos.json');

// ============================================================================
// 1. FUNCIÓN EXTRACTORA (Ventas)
// ============================================================================
async function extraerTablaFoliosEmitidos(page) {
    console.log("📂 [2/3] Yendo a la tabla de documentos EMITIDOS...");
    
    console.log("🏢 Seleccionando la empresa...");
    await page.goto('https://www1.sii.cl/cgi-bin/Portal001/mipeLaunchPage.cgi?OPCION=2&TIPO=4', { waitUntil: 'networkidle2' });
    
    await Promise.all([
        page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {}),
        page.evaluate(() => {
            const rutBuscado = '78306207'; // Tu RUT principal o sácalo del env
            const selects = document.querySelectorAll('select');
            for (const select of selects) {
                for (let i = 0; i < select.options.length; i++) {
                    if (select.options[i].text.includes(rutBuscado)) {
                        select.selectedIndex = i; 
                        const btn = document.querySelector('input[type="submit"], button[type="submit"]');
                        if (btn) btn.click();
                        return;
                    }
                }
            }
        })
    ]);

    // HASTA DÓNDE SE BAJA. Se configura con SII_MESES_ATRAS (ver
    // src/sii_core/rangoSincronizacion.mjs); sin esa variable son 1 mes, que
    // es lo que hacía antes. Vale igual para ventas y para compras.
    const fechaLimite = fechaLimiteSii();
    console.log(`📅 Bajando documentos ${describirRango()}.`);

    let facturasExtraidas = [];
    let paginaActual = 1;
    // TABLA VACÍA NO ES «SIN FOLIOS NUEVOS» · 30-09-2026
    // El 29-09 la sincronización leyó 0 facturas con más de 100 emitidas en el
    // mes y dijo «No hay folios nuevos»: la tabla del SII no había cargado.
    let tablaNoCargo = false;
    let hayMasDatos = true;
    let primerFolioAnterior = null; 

    while (hayMasDatos) {
        console.log(`⏳ Consultando página ${paginaActual} de Ventas...`);
        const urlPaginada = `https://www1.sii.cl/cgi-bin/Portal001/mipeAdminDocsEmi.cgi?RUT_RECP=&FOLIO=&RZN_SOC=&FEC_DESDE=&FEC_HASTA=&TPO_DOC=&ESTADO=&ORDEN=&NUM_PAG=${paginaActual}`;
        await page.goto(urlPaginada, { waitUntil: 'networkidle2', timeout: 60000 });

        try {
            await page.waitForSelector('table tbody tr', { timeout: 15000 });
        } catch (e) {
            console.log(`⚠️ No se encontró la tabla en la página ${paginaActual}. Terminando extracción.`);
            // En la PRIMERA página no es «no hay más»: es que no se pudo leer nada.
            if (paginaActual === 1) tablaNoCargo = true;
            break; 
        }

        const datosPagina = await page.evaluate(() => {
            const lista = [];
            const filas = document.querySelectorAll('table tbody tr'); 
            
            filas.forEach(fila => {
                const celdas = fila.querySelectorAll('td');
                if (celdas.length >= 8) { 
                    const rutReceptor = celdas[1]?.innerText.trim();
                    const razonSocial = celdas[2]?.innerText.trim();
                    const documento = celdas[3]?.innerText.trim(); 
                    const folio = celdas[4]?.innerText.trim();
                    const fecha = celdas[5]?.innerText.trim();     
                    const estado = celdas[7]?.innerText.trim(); 

                    // En emitidos el monto suele estar en la columna 6
                    let montoTxt = celdas[6]?.innerText || '0';
                    const montoTotal = parseInt(montoTxt.replace(/[^0-9]/g, '')) || 0;

                    if (rutReceptor && folio && !isNaN(folio)) {
                        let mNeto = Math.round(montoTotal / 1.19);
                        let mIva = montoTotal - mNeto;
                        
                        // SOLO LAS EXENTAS VAN SIN IVA (corregido el 10-09-2026).
                        //
                        // Antes esta condicion incluia BOLETA, y eso esta mal: una
                        // boleta electronica (39) SI es un documento afecto. Lo que
                        // pasa es que el IVA va incluido en el total en vez de
                        // mostrarse aparte, no que no exista.
                        //
                        // Tratarla como exenta subia el neto al total y dejaba el
                        // IVA en cero, o sea fuera del libro de ventas y fuera del
                        // F29. Hoy no hace dano porque no entra ninguna boleta; el
                        // dia que entren, si.
                        //
                        // La boleta exenta (41) si va sin IVA, y cae bien aca
                        // porque su nombre contiene EXENTA.
                        if (documento.toUpperCase().includes('EXENTA')) {
                            mNeto = montoTotal;
                            mIva = 0;
                        }

                        lista.push({ 
                            rutReceptor, 
                            razonSocial, 
                            documento, 
                            folio, 
                            fecha, 
                            montoTotal, 
                            estado, 
                            procesado: true, // Ya calculado matemáticamente
                            detalleCompleto: {
                                cabecera: {
                                    emisorRut: '78.306.207-0',
                                    receptorRut: rutReceptor,
                                    receptorNombre: razonSocial,
                                    montoNeto: mNeto,
                                    montoIva: mIva
                                }
                            }
                        });
                    }
                }
            });
            return lista;
        });

        if (paginaActual === 1 && datosPagina.length === 0) tablaNoCargo = true;


        // ✨ FILTRO INTELIGENTE DE FECHA (El freno de mano)
        let encontroDocViejo = false;
        const datosDelPeriodo = datosPagina.filter(doc => {
            if (!doc.fecha) return true; 
            
            const partes = doc.fecha.split(/[-/]/);
            let anio, mes, dia;
            if (partes[0].length === 4) { 
                anio = parseInt(partes[0], 10); mes = parseInt(partes[1], 10) - 1; dia = parseInt(partes[2], 10);
            } else { 
                dia = parseInt(partes[0], 10); mes = parseInt(partes[1], 10) - 1; anio = parseInt(partes[2], 10);
            }
            
            const fechaDoc = new Date(anio, mes, dia);
            
            if (fechaDoc < fechaLimite) {
                encontroDocViejo = true;
                return false; 
            }
            return true;
        });

        if (encontroDocViejo) {
            console.log(`⏱️ Límite de tiempo alcanzado (${fechaLimite.toLocaleDateString()}). Deteniendo escáner.`);
            facturasExtraidas = facturasExtraidas.concat(datosDelPeriodo);
            break; 
        }

        if (datosDelPeriodo.length === 0) {
            hayMasDatos = false; 
        } else {
            const primerFolioActual = datosDelPeriodo[0].folio;
            if (primerFolioAnterior === primerFolioActual) break; 
            primerFolioAnterior = primerFolioActual; 

            facturasExtraidas = facturasExtraidas.concat(datosDelPeriodo);
            paginaActual++;
            await new Promise(r => setTimeout(r, 1000)); 
        }
    }
    
    if (tablaNoCargo) {
        console.log(`\n⚠️ [VENTAS] La tabla de documentos del SII no cargó: NO se pudo revisar si hay documentos nuevos. Vuelve a sincronizar en un rato.`);
        facturasExtraidas.tablaNoCargo = true;
    }
    console.log(`\n✅ ¡Extracción de VENTAS completa! Total capturadas en el periodo: ${facturasExtraidas.length}`);
    return facturasExtraidas;
}

// ============================================================================
// 2. ORQUESTADOR PRINCIPAL
// ============================================================================
async function ejecutarRobotAutomatico() {
    console.log("==================================================");
    console.log("🚀 INICIANDO ROBOT DE VENTAS (SOLO TABLA & PERIODO)");
    console.log("==================================================");
    
    const isProduction = process.env.NODE_ENV === 'production';

    const browser = await puppeteer.launch({ 
        headless: isProduction ? true : false, 
        defaultViewport: null,
        args: [
            '--no-sandbox', 
            '--disable-setuid-sandbox', 
            '--disable-dev-shm-usage'
        ]
    });
    
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(60000); 

    page.on('dialog', async dialog => {
        await dialog.accept().catch(() => {});
    });

    try {
        await iniciarSesion(page);

        const facturasExtraidas = await extraerTablaFoliosEmitidos(page);
        
        let datosExistentes = fs.existsSync(rutaArchivoJSON_Emitidos) ? JSON.parse(fs.readFileSync(rutaArchivoJSON_Emitidos, 'utf8')) : [];
        
        const facturasNuevas = facturasExtraidas.filter(nueva => 
            !datosExistentes.some(guardada => guardada.folio === nueva.folio && guardada.documento === nueva.documento)
        );

        if (facturasNuevas.length > 0) {
            datosExistentes = [...datosExistentes, ...facturasNuevas];
            fs.writeFileSync(rutaArchivoJSON_Emitidos, JSON.stringify(datosExistentes, null, 2));
            // «archivo temporal» y no «base de datos local»: esto es un JSON en
            // el disco del servidor, el paso intermedio entre bajar del SII y
            // escribir en Postgres. Decirle «base de datos» hacía pensar que los
            // documentos ya estaban guardados, y el paso [2/2] que viene después
            // —el que sí escribe en la base— parecía redundante.
            console.log(`💾 ${facturasNuevas.length} folios nuevos guardados en el archivo temporal (todavía no en la base).`);
        } else {
            console.log(facturasExtraidas.tablaNoCargo
                ? `⚠️ No se pudo leer la tabla del SII: no se sabe si hay documentos de venta nuevos. Reintenta la sincronización.`
                : `📊 No hay folios de venta nuevos en el portal para el periodo analizado.`);
        }

        await cerrarSesion(page);

    } catch (error) {
        console.error("\n❌ Error Crítico:", error.message);
    } finally {
        if (browser) {
            await browser.close();
            console.log("🛑 Robot apagado correctamente.");
        }
    }
}

// ============================================================================
// EJECUCIÓN INICIAL
// ============================================================================
ejecutarRobotAutomatico();