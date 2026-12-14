// ============================================================================
// BOLETAS DE HONORARIOS RECIBIDAS DESDE EL SII · 14-12-2026
// ----------------------------------------------------------------------------
// La pestaña Honorarios de Contabilidad estaba vacía: nunca hubo robot que
// trajera las BHE recibidas. Felipe las saca a mano del informe del SII:
//
//   loa.sii.cl/cgi_IMT/TMBCOC_InformeAnualBheRec.cgi   (resumen por mes)
//   loa.sii.cl/cgi_IMT/TMBCOC_InformeMensualBheRec.cgi (el detalle de un mes)
//
// Lo que se aprendió del portal, mirando el de ENTRE PLANCHAS (573 boletas en
// 2026):
//
//   · El detalle viene en un arreglo de JavaScript dentro de la página
//     (arr_informe_mensual['nroboleta_1'] = "45", montos como enteros sin
//     puntos). Se lee eso, no la tabla: los montos salen exactos y el nombre no
//     depende de cómo el SII dibuje las celdas.
//   · estado "N" = vigente, "S" = anulada (con fechaanulacion).
//   · PAGINA DE A 100. «pagina_solicitada» en la URL NO pagina: el SII lo
//     ignora. Se pasa de página con la función listar(n) de la propia página,
//     que envía un formulario. Noviembre tenía 101 boletas y por URL se perdía
//     la última.
//   · total_boletas dice cuántas hay en el mes: si lo leído no cuadra, se avisa.
// ============================================================================
import puppeteer from 'puppeteer';
import { cerrarNavegador } from '../../components/facturacion/scripts/cerrarNavegador.mjs';
import { cerrarSesionSii } from '../../utils/siiSesion.js';
import { conCandadoSii } from '../../utils/candadoSii.js';

const BASE = 'https://loa.sii.cl/cgi_IMT';
const POR_PAGINA = 100;

const soloDigitos = (v) => String(v || '').replace(/[^0-9kK]/gi, '').toUpperCase();
const partirRut = (rut) => { const r = soloDigitos(rut); return { cuerpo: r.slice(0, -1), dv: r.slice(-1) }; };
const dosDigitos = (m) => String(m).padStart(2, '0');

export const urlInformeAnual = (rutEmpresa, anio) => {
    const { cuerpo, dv } = partirRut(rutEmpresa);
    return `${BASE}/TMBCOC_InformeAnualBheRec.cgi?rut_arrastre=${cuerpo}&dv_arrastre=${dv}&cbanoinformeanual=${anio}`;
};
export const urlInformeMensual = (rutEmpresa, anio, mes) => {
    const { cuerpo, dv } = partirRut(rutEmpresa);
    return `${BASE}/TMBCOC_InformeMensualBheRec.cgi?cbanoinformemensual=${anio}&cbmesinformemensual=${dosDigitos(mes)}`
        + `&dv_arrastre=${dv}&pagina_solicitada=0&rut_arrastre=${cuerpo}`;
};

// ─────────────────────────────────────────────── lectura (pura, sin navegador)

const entero = (v) => {
    const n = parseInt(String(v ?? '').replace(/[^0-9-]/g, ''), 10);
    return Number.isFinite(n) ? n : 0;
};
const fechaIso = (dmy) => {
    const m = String(dmy || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

/**
 * Lee una página del informe mensual. Devuelve
 * { totalBoletas, paginaActual, boletas: [{ folio, rut, nombre, fecha, bruto,
 *   retencion, liquido, anulada, fechaAnulacion, socProfesional }] }.
 * `rut` va limpio (sin puntos ni guion), como lo guarda honorario_recibido.
 */
export function leerPaginaMensual(html) {
    const texto = String(html || '');
    const xml = (k) => (texto.match(new RegExp(`xml_values\\['${k}'\\]\\s*=\\s*"([^"]*)"`)) || [])[1];
    // Cada campo: arr_informe_mensual['campo_N'] = "valor"  ó  = formatMiles("valor",'.')
    const filas = new Map();
    const re = /arr_informe_mensual\['([a-z_]+?)_(\d+)'\]\s*=\s*(?:formatMiles\(\s*)?"([^"]*)"/g;
    for (const [, campo, i, valor] of texto.matchAll(re)) {
        if (!filas.has(i)) filas.set(i, {});
        filas.get(i)[campo] = valor;
    }
    const boletas = [...filas.entries()]
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([, f]) => f)
        .filter((f) => f.nroboleta && f.rutemisor)
        .map((f) => ({
            folio: entero(f.nroboleta),
            rut: `${soloDigitos(f.rutemisor)}${soloDigitos(f.dvemisor)}`,
            nombre: String(f.nombre_emisor || '').replace(/\s+/g, ' ').trim(),
            fecha: fechaIso(f.fecha_boleta),
            bruto: entero(f.totalhonorarios),
            retencion: entero(f.retencion_receptor),
            liquido: entero(f.honorariosliquidos),
            anulada: String(f.estado || '').trim().toUpperCase() === 'S',
            fechaAnulacion: fechaIso(f.fechaanulacion),
            socProfesional: String(f.es_soc_profesional || '').trim().toUpperCase() === 'SI',
        }));
    return {
        totalBoletas: entero(xml('total_boletas')),
        paginaActual: entero(xml('pagina_actual')) || 1,
        boletas,
    };
}

/** ¿La página es el informe, o el SII nos mandó al login / a un error? */
export const esInformeMensual = (html) => /INFORME MENSUAL DE BOLETAS DE HONORARIOS|arr_informe_mensual|total_boletas/i.test(String(html || ''));

// ─────────────────────────────────────────────── el robot

/**
 * Puerta de entrada: espera su turno si otra extracción usa la misma clave
 * (dos sesiones con la misma clave se botan entre sí; ver utils/candadoSii.js).
 *
 * @param meses       [{ anio, mes }] a leer, en el orden que se quiera
 * @param onMesListo  async ({ anio, mes, boletas, totalBoletas }) — se llama apenas
 *                    se lee cada mes, para guardarlo en el acto
 * @returns { success, error, avisos, meses: [{ anio, mes, leidas }] }
 */
export async function ejecutarRobotBheRecibidas(opciones = {}) {
    const { rutLogin, etiqueta, onProgreso } = opciones;
    try {
        return await conCandadoSii(rutLogin, etiqueta, () => robotBhe(opciones), {
            onEspera: (ocupante) => {
                try { onProgreso?.({ etapa: 'espera', detalle: `Esperando a que termine ${ocupante.etiqueta}: usa la misma clave del SII…` }); }
                catch { /* informativo */ }
            },
        });
    } catch (e) {
        return { success: false, error: e.message, avisos: [], meses: [] };
    }
}

async function robotBhe({ rutLogin, clave, rutEmpresa, meses = [], onProgreso, onMesListo }) {
    if (!rutLogin) throw new Error('Falta el RUT con el que se entra al SII.');
    if (!clave) throw new Error('Falta la clave del SII.');
    const rutConsulta = rutEmpresa || rutLogin;
    const avisar = (datos) => { try { onProgreso?.(datos); } catch { /* informativo */ } };

    // Igual que el robot del RCV: en el servidor siempre oculto y sin sandbox.
    const sinPantalla = process.platform === 'linux' && !process.env.DISPLAY;
    const enServidor = process.env.NODE_ENV === 'production' || sinPantalla;
    const browser = await puppeteer.launch({
        headless: enServidor ? true : process.env.SII_HEADLESS === '1',
        defaultViewport: null,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(60000);
    page.on('dialog', (d) => d.accept().catch(() => {}));

    const avisos = [];
    const hechos = [];
    try {
        avisar({ etapa: 'honorarios', detalle: 'Entrando al SII para leer las boletas de honorarios…' });
        const primero = meses[0];
        const destino = urlInformeAnual(rutConsulta, primero?.anio || new Date().getFullYear());
        await page.goto(`https://zeusr.sii.cl/AUT2000/InicioAutenticacion/IngresoRutClave.html?${destino}`, { waitUntil: 'networkidle2' });
        await page.waitForSelector('#rutcntr, #rut', { timeout: 30000 });
        const campoRut = (await page.$('#rutcntr')) ? '#rutcntr' : '#rut';
        await page.type(campoRut, soloDigitos(rutLogin));
        await page.type('#clave', clave);
        await Promise.all([page.click('#bt_ingresar'), page.waitForNavigation({ waitUntil: 'networkidle2' })]);
        await new Promise((r) => setTimeout(r, 1000));

        // ¿Entró? Si sigue el formulario o hay un mensaje de error, se devuelve el
        // texto del SII tal cual (mismo criterio que el robot del RCV).
        const fallo = await page.evaluate(() => {
            const t = (document.body.innerText || '').trim();
            const hayForm = !!document.querySelector('#clave');
            const codigo = t.match(/El c[óo]digo de este mensaje es\s+([\d.]+)/i);
            const frase = /no es correcta|no es v[áa]lido|bloquead|no se encuentra|no est[áa] autorizado|debe ingresar|m[aá]ximo de sesiones/i.test(t);
            if (!hayForm && !codigo && !frase) return null;
            const mensaje = t.split('\n').map((l) => l.trim()).find((l) => l.length > 30 && !/^ingresar a mi sii$/i.test(l));
            return { mensaje: mensaje || null, codigo: codigo ? codigo[1] : null };
        });
        if (fallo) {
            throw new Error(`El SII respondió: "${fallo.mensaje || 'no permitió el ingreso'}"${fallo.codigo ? ` (código ${fallo.codigo})` : ''}`);
        }

        for (let i = 0; i < meses.length; i++) {
            const { anio, mes } = meses[i];
            avisar({ etapa: 'honorarios', detalle: `Leyendo boletas de honorarios de ${dosDigitos(mes)}/${anio}…`, periodosHechos: i, totalPeriodos: meses.length });
            await page.goto(urlInformeMensual(rutConsulta, anio, mes), { waitUntil: 'networkidle2' });
            let html = await page.content();
            if (!esInformeMensual(html)) {
                throw new Error(`El SII no mostró el informe de honorarios de ${dosDigitos(mes)}/${anio}. Puede que la sesión se haya cerrado.`);
            }
            const primera = leerPaginaMensual(html);
            const boletas = [...primera.boletas];
            const paginas = Math.ceil(primera.totalBoletas / POR_PAGINA);
            for (let p = 2; p <= paginas; p++) {
                await Promise.all([
                    page.waitForNavigation({ waitUntil: 'networkidle2' }),
                    page.evaluate((n) => window.listar(n), p),
                ]);
                html = await page.content();
                const sig = leerPaginaMensual(html);
                if (sig.paginaActual !== p) {
                    avisos.push(`Honorarios ${dosDigitos(mes)}/${anio}: el SII no mostró la página ${p} del informe.`);
                    break;
                }
                boletas.push(...sig.boletas);
            }
            if (boletas.length !== primera.totalBoletas) {
                avisos.push(`Honorarios ${dosDigitos(mes)}/${anio}: el SII informa ${primera.totalBoletas} boletas y se leyeron ${boletas.length}.`);
            }
            if (onMesListo) await onMesListo({ anio, mes, boletas, totalBoletas: primera.totalBoletas });
            hechos.push({ anio, mes, leidas: boletas.length });
        }
        return { success: true, error: null, avisos, meses: hechos };
    } catch (e) {
        return { success: false, error: e.message, avisos, meses: hechos };
    } finally {
        await cerrarSesionSii(page, { timeout: 8000 }).catch(() => {});
        await cerrarNavegador(browser, 'BHE-RECIBIDAS');
    }
}
