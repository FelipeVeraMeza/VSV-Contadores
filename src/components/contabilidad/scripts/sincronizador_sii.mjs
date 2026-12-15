import puppeteer from 'puppeteer';
import { cerrarNavegador } from '../../facturacion/scripts/cerrarNavegador.mjs';
// Boletas (39/41) y comprobantes de pago electrónico (48): el SII los declara
// por TOTAL DEL MES, no documento por documento. Ver src/lib/resumenRcv.js.
import {
    esPantallaResumen, leerResumenDelDom, normalizarResumen, resumenTieneDatos, tipoDteDeNombre, libroDeResumen,
} from '../../../lib/resumenRcv.js';
import { mapearColumnas, columnasQueFaltan, libroDeEncabezados } from '../../../lib/columnasRcv.js';

// ANGHELLS 11-2026 (15-12-2026): el robot leía «Ventas» y el SII todavía
// mostraba COMPRAS; las facturas de compra quedaron como ventas. Si la tabla o
// el resumen que se ve es del otro libro, no se guarda NADA de ese mes y se lee
// de nuevo desde cero (reintentable); si vuelve a pasar, la extracción falla.
export const errorLibroCruzado = (tipo, libro, mes, anio, docNombre) => {
    const nombre = (t) => (t === 'Compra' ? 'compras' : 'ventas');
    const e = new Error(`El SII mostró el registro de ${nombre(libro)} cuando el robot leía ${nombre(tipo)} (${docNombre}, ${mes}/${anio}). No se guardó nada de ese mes.`);
    e.reintentable = true;
    e.libroCruzado = true;
    return e;
};
import { cerrarSesionSii } from '../../../utils/siiSesion.js';
import { conCandadoSii } from '../../../utils/candadoSii.js';

// ==========================================
// FUNCIÓN PRINCIPAL
// ==========================================
/**
 * Puerta de entrada: el robot, pero SOLO cuando nadie más esté usando esa clave
 * del SII (ver utils/candadoSii.js — dos robots con la misma clave se botan la
 * sesión). Si está ocupada, espera y lo avisa por `onProgreso` con etapa
 * 'espera'. Mismos parámetros que el robot, más `etiqueta` (qué es este trabajo,
 * para decírselo a quien quede esperando).
 */
export async function ejecutarRobotSII(opciones = {}) {
    const { etiqueta, onProgreso } = opciones;
    const rutLogin = opciones.rutLogin || opciones.rutRepresentante || opciones.rut;
    try {
        return await conCandadoSii(rutLogin, etiqueta, () => robotSii(opciones), {
            onEspera: (ocupante, ms) => {
                if (typeof onProgreso !== 'function') return;
                const min = Math.floor(ms / 60000);
                try {
                    onProgreso({
                        etapa: 'espera',
                        detalle: `Esperando a que termine ${ocupante.etiqueta}: usa la misma clave del SII y entrar ahora le cortaría la sesión`
                            + (min ? ` (${min} min esperando)…` : '…'),
                    });
                } catch { /* informativo */ }
            },
        });
    } catch (e) {
        // La espera se agotó: misma forma de respuesta que cualquier falla del robot.
        return { success: false, error: e.message, avisos: [] };
    }
}


/**
 * Extrae compras y ventas del RCV del SII.
 *
 * FLUJO DEL PORTAL (desde el 14-12-2026):
 *   1. Se entra con el RUT DE LA EMPRESA y SU clave del SII («Clave SII ·
 *      Empresa» en la ficha). Así declara el equipo el IVA a mano.
 *   2. Si se entró con otro RUT (el de un representante, como se hacía antes),
 *      se SELECCIONA la empresa; con el de la propia empresa no hace falta.
 *   3. Se consulta el registro de compras y ventas.
 *
 * @param rutLogin          RUT con el que se inicia sesión (hoy, el de la empresa)
 * @param clave             Clave del SII de ese RUT
 * @param rutEmpresa        RUT de la empresa cuya información se consulta
 * @param rutRepresentante  alias heredado de `rutLogin`
 */
async function robotSii({
    rutLogin: rutLoginPedido, rutRepresentante, clave, rutEmpresa,
    mesDesde, anioDesde, mesHasta, anioHasta,
    rut, // alias heredado: antes se llamaba así al único RUT que se enviaba
    // AVANCE (01-12-2026). Antes el robot solo hablaba por la consola del
    // servidor y la pantalla quedaba en «Extrayendo datos...» durante minutos
    // sin decir en qué mes iba. Opcional: quien no lo pase no cambia nada.
    onProgreso,
    // MES LISTO (04-12-2026). Recibe los documentos de cada mes apenas se leen,
    // para guardarlos en el acto: si el SII se cae en el mes 8 de 12, los siete
    // anteriores ya están en la base. Si esto lanza, la extracción se detiene.
    onMesListo,
}) {
    const rutLogin = rutLoginPedido || rutRepresentante || rut;
    if (!rutLogin) throw new Error('Falta el RUT con el que se entra al SII.');
    if (!clave)    throw new Error('Falta la clave del SII.');
    const soloDigitos = (v) => String(v || '').replace(/[^0-9kK]/gi, '').toUpperCase();
    // Entró la propia empresa: no hay otra empresa que seleccionar.
    const entraLaEmpresa = !rutEmpresa || soloDigitos(rutEmpresa) === soloDigitos(rutLogin);

    // Defaults: si no se pasa rango, usa el mes actual
    const now = new Date();
    const _mesHasta = parseInt(mesHasta) || (now.getMonth() + 1);
    const _anioHasta = parseInt(anioHasta) || now.getFullYear();
    const _mesDesde = parseInt(mesDesde) || _mesHasta;
    const _anioDesde = parseInt(anioDesde) || _anioHasta;

    console.log(`\n🚀 Iniciando Robot SII | Rango: ${_mesDesde}/${_anioDesde} → ${_mesHasta}/${_anioHasta}`);
    console.log(`   Entra con: ${rutLogin}${entraLaEmpresa ? ' (la empresa)' : ` | Empresa a seleccionar: ${rutEmpresa}`}`);

    const browser = await lanzarNavegadorSii();

    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(60000);

    // Variable maestra para acumular todo
    let masterData = [];
    // Lo que el portal declaró y la extracción no pudo traer. Viaja hasta la
    // pantalla: una extracción incompleta que termina con el visto verde es
    // peor que una que falla, porque nadie la revisa.
    const avisos = [];

    // Cuántos meses hay que recorrer y cuántos van. Un fallo al avisar nunca
    // debe tumbar la extracción: por eso va envuelto.
    const totalPeriodos = Math.max(1, (_anioHasta * 12 + _mesHasta) - (_anioDesde * 12 + _mesDesde) + 1);
    let periodosHechos = 0;
    const avisar = (datos) => {
        if (typeof onProgreso !== 'function') return;
        try {
            onProgreso({ totalPeriodos, periodosHechos, documentos: masterData.length, ...datos });
        } catch { /* el avance es informativo */ }
    };

    try {
        avisar({ etapa: 'login', detalle: 'Entrando al portal del SII…' });
        // 1. LOGIN con el RUT de la empresa (o el que se haya pedido)
        await entrarAlSii(page, { rutLogin, clave, entraLaEmpresa, destino: 'https://www4.sii.cl/consdcvinternetui/' });

        // 2. SELECCIÓN DE EMPRESA: solo si se entró con otro RUT.
        if (!entraLaEmpresa) {
            avisar({ etapa: 'empresa', detalle: 'Seleccionando la empresa en el SII…' });
            await seleccionarEmpresa(page, rutEmpresa);
        }

        // 3. Registro de Compras y Ventas de la empresa seleccionada
        await page.goto('https://www4.sii.cl/consdcvinternetui/', { waitUntil: 'networkidle2' });

        // 2. CICLO: desde mesHasta/anioHasta hacia atrás hasta mesDesde/anioDesde
        let anio = _anioHasta;
        let mes = _mesHasta;

        const leerMes = async () => {
            console.log(`\n📅 --- PROCESANDO PERIODO: ${mes}/${anio} ---`);
            const enPeriodo = (modulo, detalle) => avisar({ etapa: 'periodo', mes, anio, modulo, detalle });
            enPeriodo(null, 'Consultando el registro de compras y ventas…');

            await matarPopups(page);
            await esperarFormularioRcv(page, mes, anio);
            await prepararYConsultarRCV(page, anio, mes, rutEmpresa);
            await clickConsultar(page);

            // A. COMPRAS
            // Antes era `page.click('#tabCompra')` tres segundos después de
            // «Consultar», sin esperar a que el resultado existiera: si el SII
            // tardaba o había cortado la sesión, moría con «No element found
            // for selector: #tabCompra» y nadie sabía qué significaba.
            enPeriodo('compras', 'Revisando compras…');
            await abrirPestanaRcv(page, 'compra', mes, anio);
            await new Promise(r => setTimeout(r, 2000));
            const compras = await mirarPanel(page, 'COMPRAS');
            if (!compras.vacio) {
                console.log("🛒 Escaneando tabla de Resúmenes (COMPRAS)...");
                await escanearTablaResumen(page, masterData, anio, mes, 'Compra', avisos,
                    (doc) => enPeriodo('compras', `Leyendo ${doc}`));
            }

            // B. VENTAS
            enPeriodo('ventas', 'Revisando ventas…');
            await abrirPestanaRcv(page, 'venta', mes, anio);
            await new Promise(r => setTimeout(r, 2000));
            const ventas = await mirarPanel(page, 'VENTAS');
            if (!ventas.vacio) {
                console.log("📈 Escaneando tabla de Resúmenes (VENTAS)...");
                await escanearTablaResumen(page, masterData, anio, mes, 'Venta', avisos,
                    (doc) => enPeriodo('ventas', `Leyendo ${doc}`));
            }

        };

        while (anio > _anioDesde || (anio === _anioDesde && mes >= _mesDesde)) {
            const documentosAntes = masterData.length;
            const avisosAntes = avisos.length;
            try {
                await leerMes();
            } catch (e) {
                // La página del RCV no cargó el resultado pero la sesión sigue
                // viva: se recarga y se intenta UNA vez más. Si la sesión se
                // cortó, no sirve recargar (hay que volver a entrar) y se sube.
                if (!e.reintentable) throw e;
                console.log(`   🔁 ${mes}/${anio}: ${e.message} Se recarga el registro y se intenta otra vez.`);
                masterData.length = documentosAntes;
                avisos.length = avisosAntes;
                await page.goto('https://www4.sii.cl/consdcvinternetui/', { waitUntil: 'networkidle2' });
                await leerMes();
            }

            // Si el mes no cuadra con lo que declara el SII, se lee otra vez desde
            // cero: casi siempre es una tabla que no alcanzó a cargar.
            if (avisos.length > avisosAntes) {
                console.log(`   🔁 ${mes}/${anio} no cuadra con el SII. Se lee de nuevo.`);
                masterData.length = documentosAntes;
                avisos.length = avisosAntes;
                await page.goto('https://www4.sii.cl/consdcvinternetui/', { waitUntil: 'networkidle2' });
                await leerMes();
            }

            if (onMesListo) await onMesListo({ mes, anio, documentos: masterData.slice(documentosAntes) });
            periodosHechos++;
            mes--;
            if (mes < 1) { mes = 12; anio--; }
        }

        console.log(`🏁 Proceso de escaneo terminado. Documentos recogidos: ${masterData.length}.`);
        avisar({ etapa: 'fin-portal', detalle: 'Cerrando la sesión del SII…' });
        if (!masterData.length) {
            console.log('   ↳ Si arriba dice «el portal responde No hay información», el SII no tiene nada registrado para ese periodo y la extracción está bien: no hay qué traer.');
            console.log('   ↳ Si dice «sin aviso del portal y sin filas», la página no alcanzó a cargar y hay que volver a intentar.');
        }
        return { success: true, count: masterData.length, avisos, documentos: masterData };

    } catch (e) {
        // El motivo se devuelve para que llegue a la pantalla. Antes se perdía acá
        // (`return { success: false }` sin más) y el usuario recibía un error
        // genérico aunque el SII hubiera dicho exactamente qué estaba mal.
        console.error("❌ Error crítico:", e.message);
        return { success: false, error: e.message, avisos };
    } finally {
        // Cada paso de la limpieza va protegido POR SEPARADO: si falla el cierre de
        // sesión, el navegador se cierra igual. Los documentos se devuelven en
        // memoria; antes iban a un archivo común y dos extracciones a la vez podían
        // guardar los documentos de un cliente en el libro de otro.

        // Cerrar la sesión del SII es lo primero y lo más importante: si se cae
        // el navegador sin salir, la sesión queda tomada en el portal y el
        // siguiente intento se encuentra con que "ya hay una sesión activa".
        try { await cerrarSesion(page); }
        catch (e) { console.log(`⚠️ No se pudo cerrar la sesión del SII por la vía normal: ${e.message}`); }

        await cerrarNavegador(browser, 'SYNC-SII');
    }
}

// ==========================================
// NAVEGADOR Y LOGIN COMPARTIDOS (14-12-2026)
// ----------------------------------------------------------------------------
// Los usa también el robot de la propuesta F29 (src/services/propuestaF29Sii.js):
// así los dos entran igual y reconocen igual una clave rechazada.
// ==========================================
export async function lanzarNavegadorSii() {
    // ⚠️ EN EL SERVIDOR ESTO NO ES OPCIONAL.
    //
    // Railway corre el proceso como root, y Chrome se niega a arrancar como root
    // si no se le pasa `--no-sandbox`: muere con «Running as root without
    // --no-sandbox is not supported» y el usuario ve «ERROR EN EL ROBOT» sin
    // ninguna pista de qué pasó. Reportado el 27-08-2026 al extraer de
    // ASOCIACIÓN SEMBRANDO UN SUEÑO.
    //
    // Y con el sandbox arreglado seguiría fallando por lo otro: en producción no
    // hay pantalla donde dibujar una ventana, así que allá va oculto SIEMPRE, sin
    // depender de que alguien se acuerde de poner SII_HEADLESS. Es exactamente lo
    // que ya hacían los orquestadores de `sii_core` —esta copia se quedó atrás—.
    //
    // En el computador de uno se mantiene el comportamiento de antes: ventana
    // visible para poder seguir al robot en el portal. Dos variables opcionales:
    //
    //   SII_SLOWMO=250   → frena cada acción 250 ms, para alcanzar a leer las
    //                      pantallas. Sirve sobre todo para ver el paso de
    //                      selección de empresa. Sin la variable, va a full.
    //   SII_HEADLESS=1   → lo corre oculto (para cuando ya no haga falta mirar).
    //
    // No se pregunta solo por NODE_ENV: si en el despliegue no está puesta esa
    // variable, la ventana se intentaría abrir igual y el robot moriría por lo
    // otro («Missing X server or $DISPLAY»). Un Linux sin DISPLAY no tiene dónde
    // dibujar una ventana, y eso es cierto lo diga o no una variable de entorno.
    const sinPantalla = process.platform === 'linux' && !process.env.DISPLAY;
    const enServidor = process.env.NODE_ENV === 'production' || sinPantalla;
    const slowMo = parseInt(process.env.SII_SLOWMO) || 0;
    const browser = await puppeteer.launch({
        headless: enServidor ? true : process.env.SII_HEADLESS === '1',
        slowMo,
        defaultViewport: null,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            // El /dev/shm de un contenedor es de 64 MB y a Chrome no le alcanza:
            // sin esto se cae solo en medio de la extracción.
            '--disable-dev-shm-usage',
            '--start-maximized',
            // En español y sin la barra «¿Traducir del inglés?» encima del SII
            // (14-12-2026: tapaba la esquina de la página).
            '--lang=es-CL',
            '--disable-features=Translate',
        ],
    });
    if (slowMo) console.log(`🐢 Modo lento: ${slowMo} ms por acción.`);
    return browser;
}

/**
 * Entra al SII y, si el portal no deja, lanza un Error con el TEXTO del SII
 * («El SII respondió: …»), que tipoFallaExtraccion reconoce como clave rechazada.
 * `destino`: la página a la que el SII lleva después del ingreso.
 */
export async function entrarAlSii(page, { rutLogin, clave, entraLaEmpresa = true, destino }) {
    await page.goto(`https://zeusr.sii.cl/AUT2000/InicioAutenticacion/IngresoRutClave.html?${destino}`, { waitUntil: 'networkidle2' });
    // El formulario del SII usa '#rutcntr' en unas pantallas y '#rut' en otras.
    await page.waitForSelector('#rutcntr, #rut', { timeout: 30000 });
    const campoRut = (await page.$('#rutcntr')) ? '#rutcntr' : '#rut';
    await page.type(campoRut, rutLogin.replace(/[^0-9kK]/gi, ''));
    await page.type('#clave', clave);
    await Promise.all([page.click('#bt_ingresar'), page.waitForNavigation({ waitUntil: 'networkidle2' })]);

    // ¿Entró de verdad? Se LEE la pantalla que el SII muestra después del login.
    //
    // No alcanza con mirar si sigue el campo '#clave': cuando la clave es
    // incorrecta el SII navega a una PÁGINA DE ERROR (solo el mensaje y un botón
    // "Aceptar"), sin formulario. Antes eso pasaba el chequeo y el robot seguía
    // hasta fallar más adelante con "no había ningún <select>", que hacía pensar
    // en un problema de selección de empresa cuando en realidad la clave
    // estaba mala.
    //
    // Se devuelve el TEXTO LITERAL del portal en vez de una interpretación:
    // así cualquier mensaje del SII llega al usuario tal cual, incluidos los que
    // no anticipamos (clave bloqueada, RUT sin representación vigente, etc.).
    await new Promise(r => setTimeout(r, 1500));
    const pantalla = await page.evaluate(() => {
        const texto = (document.body.innerText || '').trim();

        // Señales de que el ingreso NO se completó.
        const hayFormulario = !!document.querySelector('#clave');
        const codigoError = texto.match(/El c[óo]digo de este mensaje es\s+([\d.]+)/i);
        const fraseError = /no es correcta|no es v[áa]lido|bloquead|no se encuentra|no est[áa] autorizado|debe ingresar/i.test(texto);

        if (!hayFormulario && !codigoError && !fraseError) return null; // entró bien

        // La primera línea con contenido real es el mensaje del SII.
        const mensaje = texto
            .split('\n')
            .map(l => l.trim())
            .find(l => l.length > 30 && !/^ingresar a mi sii$/i.test(l));

        return { mensaje: mensaje || null, codigo: codigoError ? codigoError[1] : null, hayFormulario };
    });

    if (pantalla) {
        const partes = [];
        if (pantalla.mensaje) partes.push(`El SII respondió: "${pantalla.mensaje}"`);
        else if (pantalla.hayFormulario) partes.push('El SII no completó el ingreso (quedó en la pantalla de login).');
        else partes.push('El SII no permitió el ingreso.');
        if (pantalla.codigo) partes.push(`(código ${pantalla.codigo})`);
        partes.push(entraLaEmpresa
            ? `RUT usado: ${rutLogin}, el de la empresa, con su «Clave SII · Empresa».`
            : `RUT usado: ${rutLogin}.`);
        throw new Error(partes.join(' '));
    }
}

// ==========================================
// LÓGICA DE NAVEGACIÓN Y EXTRACCIÓN
// ==========================================

// Las filas de tabla a la vista; si ninguna se ve, todas (como antes).
async function filasVisibles(page) {
    const todas = await page.$$('table tbody tr');
    const vistas = [];
    for (const f of todas) {
        if (await f.evaluate(el => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length)).catch(() => false)) vistas.push(f);
    }
    return vistas.length ? vistas : todas;
}

async function escanearTablaResumen(page, masterData, anio, mes, tipo, avisos = [], alAbrir = null) {
    // LO QUE EL PORTAL DICE QUE HAY, ANTES DE TOCAR NADA.
    // Es la única forma de saber si la extracción se trajo todo: se compara
    // contra esto al final. Sin esta comparación, un tipo de documento que el
    // robot no sabe leer desaparece sin que nadie se entere — que es
    // exactamente lo que pasó con las boletas.
    const declaradoPorElSii = await page.evaluate(() =>
        // Solo las filas VISIBLES (ANGHELLS 11-2026: quedan tablas escondidas).
        (() => { const seVe = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
            const filas = Array.from(document.querySelectorAll('table tbody tr'));
            return filas.some(seVe) ? filas.filter(seVe) : filas; })().map((tr) => {
            const tds = tr.querySelectorAll('td');
            if (tds.length < 2) return null;
            return {
                nombre: (tds[0].innerText || '').trim(),
                documentos: Number((tds[1].innerText || '').replace(/[^\d]/g, '')) || 0,
            };
        }).filter(Boolean)
    );

    const filas = await filasVisibles(page);
    // Tercera vía por la que una extracción volvía en cero sin decir nada: la
    // tabla de resúmenes existe pero ninguna fila trae enlace, así que el bucle
    // de abajo no entra nunca y no se guarda un solo documento.
    let abiertos = 0;
    for (let i = 0; i < filas.length; i++) {
        // Tras «Volver» el SII a veces tarda en dibujar de nuevo el resumen: la
        // fila i todavía no existe y el robot se caía con «Cannot read
        // properties of undefined (reading '$')» (ANGHELLS 11-2026, 15-12-2026).
        // Se espera hasta 20 s; si no vuelve, se dice y no se inventa nada.
        let currentFilas = await filasVisibles(page);
        for (let espera = 0; espera < 20 && !currentFilas[i]; espera++) {
            await new Promise(r => setTimeout(r, 1000));
            currentFilas = await filasVisibles(page);
        }
        if (!currentFilas[i]) {
            const aviso = `${tipo} ${mes}/${anio}: el SII no volvió a mostrar el resumen (fila ${i + 1} de ${filas.length}); no se pudieron abrir los documentos que siguen.`;
            console.log(`   ❌ ${aviso}`);
            avisos.push(aviso);
            break;
        }
        const link = await currentFilas[i].$('a');

        if (link) {
            abiertos++;
            const nombreDoc = await page.evaluate(el => el.innerText.trim(), link);
            console.log(` 📄 Clic en: ${nombreDoc}`);
            if (alAbrir) alAbrir(nombreDoc);

            await link.click();
            await new Promise(r => setTimeout(r, 3000)); 

            // ¿EL SII ABRIÓ LA TABLA DE DETALLE O EL RESUMEN DEL MES?
            //
            // Las boletas (39, 41) y los comprobantes de pago electrónico (48) no
            // se declaran documento por documento: el portal abre la pantalla
            // «RESUMEN EN REGISTRO DE VENTA», un formulario con los totales.
            // `escanearTablaDetalle` busca filas de 13 columnas, no encuentra
            // ninguna y se va en blanco sin avisar. Así se perdían las ventas
            // completas de cualquier cliente que emita boletas: MR PASTA tenía
            // $34.080.032 en agosto y el sistema veía $38.815.
            const textoPantalla = await page.evaluate(() => document.body.innerText);
            const libroResumen = esPantallaResumen(textoPantalla) ? libroDeResumen(textoPantalla) : null;
            if (libroResumen && libroResumen !== tipo) throw errorLibroCruzado(tipo, libroResumen, mes, anio, nombreDoc);
            if (esPantallaResumen(textoPantalla)) {
                const datos = await page.evaluate(leerResumenDelDom);
                const registro = normalizarResumen(datos, {
                    periodo: `${mes}/${anio}`, categoria: tipo, documentoOrigen: nombreDoc,
                });
                if (resumenTieneDatos(registro)) {
                    masterData.push(registro);
                    console.log(`   Σ ${nombreDoc}: ${registro.Numero_Documentos} documento(s), `
                        + `neto $${Number(registro.Monto_Neto).toLocaleString('es-CL')}, `
                        + `IVA $${Number(registro.IVA_Recuperable).toLocaleString('es-CL')} — se guarda como total del mes.`);
                } else {
                    // Un mes sin boletas trae todo en cero: no es un error, pero
                    // se dice, porque un silencio acá fue justamente el problema.
                    console.log(`   Σ ${nombreDoc}: el resumen del mes viene en cero. No se guarda nada.`);
                }
            } else {
                await escanearTablaDetalle(page, masterData, anio, mes, tipo, nombreDoc, avisos);
            }

            await page.evaluate(() => {
                const btnVolver = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Volver'));
                if (btnVolver) btnVolver.click();
            });
            await new Promise(r => setTimeout(r, 2000));
        }
    }
    if (!abiertos) {
        console.log(`   ⚠️  ${tipo}: la tabla tiene ${filas.length} fila(s) pero ninguna con enlace para abrir el detalle. No se extrajo nada.`);
    }

    cuadrarContraElPortal(declaradoPorElSii, masterData, anio, mes, tipo, avisos);
}

/**
 * Compara, tipo por tipo, lo que el portal declaró contra lo que se trajo.
 *
 * Una fila de total del mes vale por los documentos que representa (223
 * boletas son 223, no una), así que se cuenta por `Numero_Documentos`.
 */
export function cuadrarContraElPortal(declarado, masterData, anio, mes, tipo, avisos) {
    const periodo = `${mes}/${anio}`;

    for (const fila of declarado) {
        if (!fila.documentos) continue;
        const dte = tipoDteDeNombre(fila.nombre);

        const traidos = masterData.filter((d) =>
            d.Periodo === periodo && d.Categoria === tipo && tipoDteDeNombre(d.Documento_Origen) === dte);
        const cuenta = traidos.reduce((n, d) => n + (d.Es_Resumen ? Number(d.Numero_Documentos) || 0 : 1), 0);

        if (cuenta === 0) {
            const aviso = `${tipo} ${periodo} · ${fila.nombre}: el SII declara ${fila.documentos} documento(s) y no se trajo ninguno.`;
            console.log(`   ❌ ${aviso}`);
            avisos.push(aviso);
        } else if (cuenta !== fila.documentos) {
            const desajuste = `${tipo} ${periodo} · ${fila.nombre}: el SII declara `
                + `${fila.documentos} documento(s) y se trajeron ${cuenta}.`;

            if (traidos.some((d) => d.Es_Resumen)) {
                // En una fila de total del mes no hay explicación inocente: ese
                // número sale del MISMO formulario del que salieron los montos.
                // Si no cuadra, se leyó mal, y entonces los montos tampoco
                // sirven. Es un aviso, no un comentario al margen.
                console.log(`   ❌ ${desajuste}`);
                avisos.push(desajuste);
            } else {
                // FALTAR DOCUMENTOS NO ES UN COMENTARIO AL MARGEN.
                //
                // Esto era un ⚠️ que no se acumulaba, con el argumento de que
                // el portal actualiza el resumen antes que el listado. Pero
                // agosto de MR PASTA salió así —«se trajeron 100» de 137— y el
                // aviso se perdió entre el resto del log: 37 facturas y
                // $1.929.905 de crédito fiscal que nadie echó de menos.
                //
                // Si el portal declara más de lo que se trajo, se avisa fuerte.
                // Un mes al que le faltan compras no se puede contabilizar, y
                // eso tiene que llegar a la pantalla, no solo al log.
                console.log(`   ❌ ${desajuste}`);
                avisos.push(desajuste);
            }
        } else {
            console.log(`   ✓  ${tipo} ${periodo} · ${fila.nombre}: ${cuenta} de ${fila.documentos}.`);
        }
    }
}

export async function escanearTablaDetalle(page, masterData, anio, mes, tipo, docNombre, avisos = []) {
    // SE PIDE LA PÁGINA MÁS GRANDE QUE EL PORTAL OFREZCA, NO UN 100 FIJO.
    //
    // Pedir «100» a ciegas tiene dos problemas: si el SII algún día ofrece 500,
    // se siguen trayendo de a 100 y se pagina de más; y si NO ofrece 100, el
    // value queda en un valor inexistente y el portal lo ignora. Se lee lo que
    // hay y se elige el mayor.
    //
    // Aun así el tope existe —hoy es 100— y agosto de MR PASTA son 137: por eso
    // paginar no es opcional, es la única forma de traerlos todos.
    const porPagina = await page.evaluate(() => {
        const select = document.querySelector('select[name$="length"]');
        if (!select) return null;
        const valores = Array.from(select.options)
            .map((o) => Number(o.value || o.text))
            .filter((v) => Number.isFinite(v) && v > 0);
        if (!valores.length) return null;
        const mayor = Math.max(...valores);
        select.value = String(mayor);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return mayor;
    });
    console.log(`🔍 Tabla configurada a ${porPagina ?? '(el portal no ofreció selector)'} resultados por página...`);
    await new Promise(r => setTimeout(r, 3000));

    // LAS COLUMNAS SE IDENTIFICAN POR SU NOMBRE, NO POR SU POSICIÓN.
    //
    // La tabla de compras tiene 24 columnas; la de ventas, otras tantas en otro
    // orden. Leerlas por posición fija hacía que el «Total Otros Impuestos»
    // entrara como monto total y que, en ventas, el IVA entrara como neto.
    // Ver src/lib/columnasRcv.js para el detalle del daño.
    //
    // CUÁL DE TODAS LAS TABLAS ES LA QUE TRAE LOS DATOS.
    //
    // El portal no muestra una tabla: muestra varias que dicen «Folio».
    //   · la de encabezados fijos que sostiene la barra de scroll horizontal,
    //     que no tiene ni una fila de datos;
    //   · la de verdad, que además repite los encabezados en un <tfoot>.
    //
    // Quedarse con «la primera que mencione Folio» agarraba la vacía: los
    // encabezados se leían bien —por eso el log decía «Columnas reconocidas»—
    // pero el tbody no tenía filas y la extracción terminaba en «0 documentos»
    // sin un solo error. Las compras de MR PASTA (137 de agosto, 93 de
    // septiembre) se perdieron así, en verde.
    //
    // La regla, y la misma en los dos evaluate: de las tablas que hablan de
    // Folio, la que TIENE FILAS. Si ninguna tiene, se devuelve la primera para
    // que el aviso de más abajo pueda decir qué encabezados se vieron.
    const encabezados = await page.evaluate(() => {
        // ANGHELLS 11-2026: la tabla de un detalle ANTERIOR sigue en la página,
        // escondida y con filas. Primero las VISIBLES; si no hay, como antes.
        const seVe = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
        const todas = Array.from(document.querySelectorAll('table')).filter((t) =>
            Array.from(t.querySelectorAll('th')).some((th) => /folio/i.test(th.innerText || '')));
        const candidatas = todas.some(seVe) ? todas.filter(seVe) : todas;
        const tabla = candidatas.find((t) => t.querySelectorAll('tbody tr').length) || candidatas[0];
        if (!tabla) return null;
        // Solo los encabezados de ARRIBA. El <tfoot> los repite —48 <th> donde
        // hay 24 columnas— y hoy eso no corre los índices, porque se busca con
        // indexOf y gana la primera coincidencia. Se acota igual: si mañana la
        // búsqueda cambia, el pie deja de ser inofensivo y esto ya está a salvo.
        const fila = tabla.querySelector('thead tr:last-of-type') || tabla;
        return Array.from(fila.querySelectorAll('th')).map((th) => th.innerText);
    });

    if (!encabezados) {
        const aviso = `${tipo} ${mes}/${anio} · ${docNombre}: no se encontró la tabla de detalle. No se extrajo nada.`;
        console.log(`   ❌ ${aviso}`);
        avisos.push(aviso);
        return;
    }

    const libro = libroDeEncabezados(encabezados);
    if (libro && libro !== tipo) throw errorLibroCruzado(tipo, libro, mes, anio, docNombre);

    const cols = mapearColumnas(encabezados);
    const faltan = columnasQueFaltan(cols);

    if (faltan.length) {
        // Antes esto no existía y era justamente el agujero: con las columnas
        // corridas, el robot guardaba números equivocados y terminaba en verde.
        // Un dato plausible y falso en el libro es peor que uno que falta.
        const aviso = `${tipo} ${mes}/${anio} · ${docNombre}: la tabla del SII cambió de columnas. `
            + `No se encontró ${faltan.join(', ')} entre «${encabezados.join(' | ')}». No se guardó nada de este tipo.`;
        console.log(`   ❌ ${aviso}`);
        avisos.push(aviso);
        return;
    }

    console.log(`   📐 Columnas reconocidas: ${Object.entries(cols).map(([k, v]) => `${k}=${v}`).join(' ')}`);

    let continuar = true;
    while (continuar) {
        const datos = await page.evaluate((anio, mes, tipo, docNombre, cols) => {
            // La misma regla que arriba: la que tiene filas, no la primera.
            // ANGHELLS 11-2026: la tabla de un detalle ANTERIOR sigue en la página,
            // escondida y con filas. Primero las VISIBLES; si no hay, como antes.
            const seVe = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
            const todas = Array.from(document.querySelectorAll('table')).filter((t) =>
                Array.from(t.querySelectorAll('th')).some((th) => /folio/i.test(th.innerText || '')));
            const candidatas = todas.some(seVe) ? todas.filter(seVe) : todas;
            const tabla = candidatas.find((t) => t.querySelectorAll('tbody tr').length);
            if (!tabla) return [];

            const texto = (tds, i) => (i === undefined || !tds[i]) ? '' : (tds[i].innerText || '').trim();

            return Array.from(tabla.querySelectorAll('tbody tr')).map((tr) => {
                const tds = tr.querySelectorAll('td');
                if (!tds.length) return null;

                const folio = texto(tds, cols.folio);
                const neto = texto(tds, cols.neto);
                const total = texto(tds, cols.total);

                // Una fila sin folio y sin montos es el relleno que el portal
                // deja cuando la página no alcanzó a cargar.
                if (!folio && !neto && !total) return null;

                // LA RAZÓN SOCIAL VIVE EN EL GLOBITO DEL RUT, no en una columna.
                // El portal la cuelga del enlace; según la pantalla la pone en
                // un atributo o en otro, así que se prueban todos y, si no está,
                // se deja vacía en vez de inventar algo.
                let razon = texto(tds, cols.razon);
                if (!razon && cols.rut !== undefined && tds[cols.rut]) {
                    const enlace = tds[cols.rut].querySelector('a') || tds[cols.rut];
                    for (const attr of ['title', 'data-original-title', 'uib-tooltip', 'tooltip', 'aria-label', 'data-tooltip']) {
                        const v = enlace.getAttribute && enlace.getAttribute(attr);
                        if (v && v.trim().length > 2) { razon = v.trim(); break; }
                    }
                }

                return {
                    Periodo: `${mes}/${anio}`,
                    Categoria: tipo,
                    Documento_Origen: docNombre,
                    Tipo: texto(tds, cols.tipo),
                    RUT_Proveedor: texto(tds, cols.rut),
                    Razon_Social: razon,
                    Folio: folio,
                    Fecha_Docto: texto(tds, cols.fecha),
                    Monto_Exento: texto(tds, cols.exento),
                    Monto_Neto: neto,
                    IVA_Recuperable: texto(tds, cols.iva),
                    Monto_Total: total,
                };
            }).filter((i) => i !== null);
        }, anio, mes, tipo, docNombre, cols);

        masterData.push(...datos);
        // CERO FILAS NO ES UN ÉXITO.
        //
        // Antes esto decía «✅ Extraídos 0 documentos reales» y seguía de largo:
        // el aviso recién aparecía al final, al cuadrar contra el portal, y en
        // el log quedaba un visto verde donde se había perdido un mes entero de
        // compras. Si la tabla se abrió y no dio ni una fila, se dice acá.
        if (!datos.length) {
            const aviso = `${tipo} ${mes}/${anio} · ${docNombre}: se abrió el detalle y no se leyó ninguna fila.`;
            console.log(`   ❌ ${aviso}`);
            if (!avisos.includes(aviso)) avisos.push(aviso);
        } else {
            console.log(`✅ Extraídos ${datos.length} documentos reales.`);
        }

        // PASAR DE PÁGINA, Y SABER SI DE VERDAD PASÓ.
        //
        // Antes se hacía clic en «Siguiente» y se creía en el clic. Si el
        // enlace estaba pero no reaccionaba, la vuelta siguiente releía la
        // MISMA página y los documentos entraban dos veces; si el portal
        // nombraba el enlace de otro modo, se cortaba en la primera página sin
        // decir nada —que es lo que pasó con agosto de MR PASTA: 100 de 137—.
        //
        // Ahora se anota el primer folio de la página, se pide el cambio y se
        // espera a que ese folio CAMBIE. Si no cambia, no se pasó de página y
        // se corta: mejor quedarse corto y avisar que duplicar documentos en un
        // libro contable.
        const folioAntes = await page.evaluate(() => {
            // ANGHELLS 11-2026: la tabla de un detalle ANTERIOR sigue en la página,
            // escondida y con filas. Primero las VISIBLES; si no hay, como antes.
            const seVe = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
            const todas = Array.from(document.querySelectorAll('table')).filter((t) =>
                Array.from(t.querySelectorAll('th')).some((th) => /folio/i.test(th.innerText || '')));
            const candidatas = todas.some(seVe) ? todas.filter(seVe) : todas;
            const tabla = candidatas.find((t) => t.querySelectorAll('tbody tr').length);
            return tabla?.querySelector('tbody tr')?.innerText ?? null;
        });

        const pidioSiguiente = await page.evaluate(() => {
            const deshabilitado = (a) => {
                const li = a.closest('li');
                return (li && li.className.includes('disabled'))
                    || a.className.includes('disabled')
                    || a.getAttribute('aria-disabled') === 'true';
            };
            // «Página siguiente» en el registro de compras, «Siguiente» en otras
            // pantallas; también el » que el portal usa a veces.
            const seVe = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
            const enlaces = Array.from(document.querySelectorAll('a, button')).filter((a) => {
                const t = (a.innerText || '').trim();
                return /^(página\s+)?siguiente$/i.test(t) || t === '»';
            });
            const enlace = enlaces.find(seVe) || enlaces[0];
            if (!enlace || deshabilitado(enlace)) return false;
            enlace.click();
            return true;
        });

        if (!pidioSiguiente) {
            continuar = false;
        } else {
            await new Promise(r => setTimeout(r, 3000));
            const folioDespues = await page.evaluate(() => {
                // ANGHELLS 11-2026: la tabla de un detalle ANTERIOR sigue en la página,
                // escondida y con filas. Primero las VISIBLES; si no hay, como antes.
                const seVe = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
                const todas = Array.from(document.querySelectorAll('table')).filter((t) =>
                    Array.from(t.querySelectorAll('th')).some((th) => /folio/i.test(th.innerText || '')));
                const candidatas = todas.some(seVe) ? todas.filter(seVe) : todas;
                const tabla = candidatas.find((t) => t.querySelectorAll('tbody tr').length);
                return tabla?.querySelector('tbody tr')?.innerText ?? null;
            });
            continuar = folioDespues !== null && folioDespues !== folioAntes;
            if (!continuar) {
                const aviso = `${tipo} ${mes}/${anio} · ${docNombre}: se pidió la página siguiente y la tabla no cambió. `
                    + `Se corta acá para no repetir documentos; puede faltar parte del detalle.`;
                console.log(`   ❌ ${aviso}`);
                if (!avisos.includes(aviso)) avisos.push(aviso);
            }
        }
    }
}

// ==========================================
// AYUDANTES
// ==========================================

/**
 * Selecciona, dentro del portal, la empresa cuya información se va a extraer.
 *
 * Un representante legal puede tener varias empresas asociadas: después del login
 * el SII muestra un <select> para elegir de cuál se opera. Recién con esa empresa
 * en contexto el RCV devuelve SUS compras y ventas.
 *
 * Es tolerante a propósito: si el representante tiene una sola empresa el SII
 * entra directo y no hay nada que elegir. En ese caso se sigue adelante en vez de
 * abortar, y se deja registro en consola de lo que encontró — el robot corre con
 * el navegador visible, así que la primera pasada real muestra qué pasó.
 */
async function seleccionarEmpresa(page, rutEmpresa) {
    if (!rutEmpresa) {
        console.log('ℹ️  Sin RUT de empresa: se opera con el contribuyente del login.');
        return;
    }
    // Solo el cuerpo del RUT, sin puntos, guion ni dígito verificador: en el
    // selector el texto viene con formatos distintos según la pantalla.
    const cuerpo = String(rutEmpresa).replace(/[^0-9kK]/gi, '').slice(0, -1);

    // Mismo patrón que ya funciona en nota_credito_debito.mjs
    const URL_SELECCION = 'https://www1.sii.cl/cgi-bin/Portal001/mipeSelEmpresa.cgi?DESDE_DONDE_URL=OPCION%3D2%26TIPO%3D4';

    for (const intento of ['pagina-actual', 'portal-seleccion']) {
        if (intento === 'portal-seleccion') {
            try {
                await page.goto(URL_SELECCION, { waitUntil: 'networkidle2' });
            } catch {
                console.log('⚠️  No se pudo abrir el portal de selección de empresa.');
                return;
            }
        }

        const resultado = await page.evaluate((cuerpoRut) => {
            const selects = Array.from(document.querySelectorAll('select'));
            for (const select of selects) {
                const opciones = Array.from(select.options);
                const opt = opciones.find(o => o.text.replace(/[^0-9kK]/gi, '').includes(cuerpoRut)
                                            || (o.value || '').replace(/[^0-9kK]/gi, '').includes(cuerpoRut));
                if (opt) {
                    select.value = opt.value;
                    select.dispatchEvent(new Event('change', { bubbles: true }));
                    const btn = document.querySelector('input[type="submit"], button[type="submit"], input[name="btnContinuar"]');
                    if (btn) btn.click();
                    return { ok: true, texto: opt.text.trim() };
                }
            }
            return {
                ok: false,
                // Se devuelve lo que había para poder diagnosticar sin adivinar.
                opciones: selects.flatMap(s => Array.from(s.options).map(o => o.text.trim())).slice(0, 25),
            };
        }, cuerpo);

        if (resultado.ok) {
            console.log(`🏢 Empresa seleccionada: ${resultado.texto}`);
            await new Promise(r => setTimeout(r, 2500));
            return;
        }
        // Pausa para alcanzar a mirar la pantalla cuando no encontró la empresa:
        // SII_PAUSA=15 deja el navegador quieto 15 segundos en ese punto.
        const pausa = parseInt(process.env.SII_PAUSA) || 0;
        if (pausa && intento === 'portal-seleccion') {
            console.log(`⏸️  Pausa de ${pausa}s para que revises la pantalla de selección...`);
            await new Promise(r => setTimeout(r, pausa * 1000));
        }
        if (intento === 'portal-seleccion') {
            console.log(`⚠️  No se encontró la empresa ${rutEmpresa} en el selector.`);
            if (resultado.opciones?.length) {
                console.log('   Opciones disponibles:', resultado.opciones.join(' | '));
            } else {
                console.log('   No había ningún <select>: probablemente el representante tiene una sola empresa.');
            }
        }
    }
}

// En la página del RCV los tres desplegables son, en orden: RUT de la empresa,
// mes y año.
//
// El del RUT se elige buscando la empresa pedida. Antes se hacía
// `selectedIndex = options.length - 1`, o sea la ÚLTIMA de la lista: con un
// representante que tiene varias empresas, el robot extraía la que quedara al
// final y la guardaba bajo el empresaId solicitado. Datos de otra empresa en el
// libro equivocado, sin ningún aviso.
async function prepararYConsultarRCV(page, anio, mes, rutEmpresa) {
    // SEMBRANDO UN SUEÑO 11-2026 (15-12-2026): «El SII no dejó elegir el
    // período». Los desplegables aparecen antes que sus opciones: se espera
    // (hasta 15 s) a que estén el mes y el año, y se reintenta hasta 3 veces.
    const mm = String(mes).padStart(2, '0');
    await page.waitForFunction((m, a) => {
        const s = document.querySelectorAll('select');
        return s.length >= 3 && [...s[1].options].some(o => o.value === m) && [...s[2].options].some(o => o.value === a);
    }, { timeout: 15000, polling: 500 }, mm, String(anio)).catch(() => {});
    let puesto = null;
    for (let intento = 1; intento <= 3; intento++) {
        puesto = await ponerRutYPeriodo(page, anio, mes, rutEmpresa);
        if (puesto.mes === undefined || (Number(puesto.mes) === Number(mes) && Number(puesto.anio) === Number(anio))) break;
        if (intento < 3) await new Promise(r => setTimeout(r, 2000));
    }
    await terminarDePreparar(page, anio, mes, rutEmpresa, puesto);
}

const ponerRutYPeriodo = (page, anio, mes, rutEmpresa) => page.evaluate((a, m, rutObjetivo) => {
        const selects = document.querySelectorAll('select');
        let textoRut = null;

        if (selects[0]) {
            const opciones = Array.from(selects[0].options);
            const cuerpo = rutObjetivo ? String(rutObjetivo).replace(/[^0-9kK]/gi, '').slice(0, -1) : null;
            const opt = cuerpo
                ? opciones.find(o => o.text.replace(/[^0-9kK]/gi, '').includes(cuerpo)
                                  || (o.value || '').replace(/[^0-9kK]/gi, '').includes(cuerpo))
                : null;
            // Sin coincidencia se mantiene lo que el portal ya tenía puesto, en vez
            // de cambiar a una empresa al azar.
            if (opt) selects[0].value = opt.value;
            selects[0].dispatchEvent(new Event('change'));
            textoRut = selects[0].options[selects[0].selectedIndex]?.text?.trim() || null;
        }
        if (selects[1]) { selects[1].value = m.toString().padStart(2, '0'); selects[1].dispatchEvent(new Event('change')); }
        if (selects[2]) { selects[2].value = a.toString(); selects[2].dispatchEvent(new Event('change')); }
        const ofrece = (s) => (s ? [...s.options].map(o => o.value).filter(Boolean) : []);
        return { textoRut, mes: selects[1]?.value, anio: selects[2]?.value, meses: ofrece(selects[1]), anios: ofrece(selects[2]) };
    }, anio, mes, rutEmpresa || null);

async function terminarDePreparar(page, anio, mes, rutEmpresa, puesto) {
    const elegido = puesto.textoRut;

    // Si el portal quedó en otra empresa o en otro mes, seguir sería guardar
    // documentos ajenos con la etiqueta equivocada.
    const soloRut = (v) => String(v || '').replace(/[^0-9kK]/gi, '');
    if (rutEmpresa && soloRut(elegido).length > 6 && !soloRut(elegido).includes(soloRut(rutEmpresa).slice(0, -1))) {
        throw new Error(`El SII no muestra a la empresa ${rutEmpresa} en la cuenta con la que se entró (quedó en ${elegido}).`);
    }
    if (puesto.mes !== undefined && (Number(puesto.mes) !== Number(mes) || Number(puesto.anio) !== Number(anio))) {
        const ofrecidos = puesto.meses?.length || puesto.anios?.length
            ? ` Ofrece meses ${puesto.meses.join(', ') || 'ninguno'} y años ${puesto.anios.join(', ') || 'ninguno'}.` : ' No había opciones cargadas.';
        throw new Error(`El SII no dejó elegir el período ${mes}/${anio} (se intentó 3 veces).${ofrecidos}`);
    }

    if (elegido) console.log(`   RUT consultado en el portal: ${elegido}`);
    await new Promise(r => setTimeout(r, 1000));
}

async function clickConsultar(page) {
    await page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Consultar'));
        if (btn) btn.click();
    });
    await new Promise(r => setTimeout(r, 3000));
}

// ── ESPERAR AL PORTAL EN VEZ DE CONFIAR EN PAUSAS FIJAS · 10-12-2026 ─────────
//
// El registro de compras y ventas es una aplicación Angular: la página «carga»
// (networkidle2) y recién después dibuja los desplegables, y el resultado de
// «Consultar» llega varios segundos más tarde. Con pausas fijas, cualquier
// lentitud del SII —o una sesión cortada— terminaba en un error de Puppeteer en
// inglés. Ahora se espera lo que hace falta y, si no aparece, se mira la
// pantalla para decir QUÉ pasó.

const ESPERA_RCV_MS = 30000;

const PESTANAS_RCV = {
    compra: '#tabCompra, a[ui-sref="compra"]',
    venta: 'a[ui-sref="venta"], #tabVenta',
};

/** Qué muestra el portal ahora: ¿se cortó la sesión?, ¿hay un aviso? */
async function leerPantallaSii(page) {
    try {
        return await page.evaluate(() => {
            const texto = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
            const enLogin = /AUT2000|IngresoRutClave/i.test(location.href) || !!document.querySelector('#clave');
            const sesionCortada = enLogin
                || /sesi[óo]n (ha )?(expirad|caducad|terminad|finalizad|cerrad)|vuelva a (autenticarse|ingresar)|debe autenticarse/i.test(texto);
            const alerta = Array.from(document.querySelectorAll('.alert, .alert-danger, .modal-body'))
                .map(el => (el.innerText || '').replace(/\s+/g, ' ').trim()).find(t => t.length > 5) || null;
            return { sesionCortada, alerta: alerta ? alerta.slice(0, 160) : null, url: location.href };
        });
    } catch {
        // Si ni siquiera se puede leer la página, la pestaña se cerró o navegó
        // a medias: se trata como sesión perdida.
        return { sesionCortada: true, alerta: null, url: null };
    }
}

function errorDePortal(pantalla, queFalta, mes, anio) {
    if (pantalla.sesionCortada) {
        // No se reintenta dentro del robot: sin sesión hay que volver a entrar.
        return new Error(`El SII cerró la sesión mientras se consultaba ${mes}/${anio}. `
            + 'Pasa cuando alguien más entra al SII con la misma clave (otra persona en el portal u otro sistema). '
            + 'Vuelve a intentar en unos minutos.');
    }
    const e = new Error(`El SII no mostró ${queFalta} de ${mes}/${anio} después de ${ESPERA_RCV_MS / 1000} segundos`
        + (pantalla.alerta ? ` (el portal dice: «${pantalla.alerta}»).` : '.'));
    e.reintentable = true;
    return e;
}

/** Espera a que el formulario del RCV (desplegables y «Consultar») esté dibujado. */
async function esperarFormularioRcv(page, mes, anio) {
    const listo = await page.waitForFunction(() => {
        const hayBoton = Array.from(document.querySelectorAll('button')).some(b => (b.innerText || '').includes('Consultar'));
        const haySelect = Array.from(document.querySelectorAll('select')).some(s => s.options.length > 0);
        return hayBoton && haySelect;
    }, { timeout: ESPERA_RCV_MS }).then(() => true, () => false);
    if (!listo) throw errorDePortal(await leerPantallaSii(page), 'el formulario del registro de compras y ventas', mes, anio);
}

/** Espera la pestaña Compra o Venta del resultado y la abre. */
async function abrirPestanaRcv(page, cual, mes, anio) {
    const selector = PESTANAS_RCV[cual];
    const pestana = await page.waitForSelector(selector, { timeout: ESPERA_RCV_MS }).catch(() => null);
    if (!pestana) {
        throw errorDePortal(await leerPantallaSii(page), `el resultado (pestaña ${cual === 'compra' ? 'Compras' : 'Ventas'})`, mes, anio);
    }
    // Se hace clic en el PRIMER selector de la lista que exista —el que se usó
    // siempre—; el otro es solo el respaldo por si el SII renombra el id.
    for (const s of selector.split(', ')) {
        const el = await page.$(s);
        if (el) { await el.click(); return; }
    }
    await pestana.click();
}

// Solo para las pruebas (qa/casos/sii-rcv-esperas.test.mjs), con páginas simuladas.
export const _paraPruebas = { esperarFormularioRcv, abrirPestanaRcv, leerPantallaSii, prepararYConsultarRCV };

/**
 * Mira la pestaña que está a la vista y CUENTA lo que hay, dejándolo en el log.
 *
 * POR QUÉ NO ES YA `estaVacio()`
 * Antes esto respondía sí/no mirando `document.querySelector('.alert-danger')`, y
 * eso tenía dos defectos que se notan justo cuando una extracción vuelve en cero:
 *
 *   1. PREGUNTABA AL DOCUMENTO ENTERO. El portal es una aplicación Angular y deja
 *      los paneles de Compras y de Ventas los DOS en el DOM, mostrando uno. Así
 *      que el aviso «No hay información» del panel ESCONDIDO se podía leer como
 *      si fuera el del panel visible, y se saltaba una pestaña que sí tenía datos.
 *   2. NO DEJABA RASTRO. Tanto «el SII dijo que no hay nada» como «no encontré la
 *      tabla» terminaban en el mismo silencio, y la corrida acababa en 0
 *      documentos sin una línea que dijera cuál de las dos cosas pasó. Fue
 *      exactamente lo que ocurrió con A&L SOLUCIONES el 27-08-2026: cero
 *      documentos y ninguna forma de saber por qué.
 *
 * Ahora se limita al panel visible y escribe en el log lo que vio: el aviso
 * textual del portal, cuántas filas de resumen hay y en qué quedaron los tres
 * desplegables (empresa, mes, año). Con eso la próxima corrida se diagnostica
 * leyendo el log, sin adivinar.
 */
async function mirarPanel(page, etiqueta) {
    const visto = await page.evaluate(() => {
        const seVe = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));

        // El panel a la vista. Si no se reconoce ninguno se cae al documento
        // entero, que es como se comportaba antes.
        const paneles = Array.from(document.querySelectorAll('.tab-pane, .tab-content > div, [ui-view]'));
        const panel = paneles.find(seVe) || document.body;

        const alerta = Array.from(panel.querySelectorAll('.alert-danger, .alert')).find(seVe);
        return {
            aviso: alerta ? alerta.innerText.trim().replace(/\s+/g, ' ').slice(0, 160) : null,
            filas: panel.querySelectorAll('table tbody tr').length,
            enlaces: panel.querySelectorAll('table tbody tr a').length,
            periodo: Array.from(document.querySelectorAll('select'))
                .map((s) => (s.options[s.selectedIndex]?.text || s.value || '').trim())
                .filter(Boolean).join(' · '),
        };
    });

    // Solo se da por vacío cuando el portal lo dice EN EL PANEL VISIBLE. Ante la
    // duda se intenta escanear: traerse cero filas de una tabla que existe es
    // barato, saltarse una pestaña con datos no.
    const vacio = !!(visto.aviso && /no hay informaci/i.test(visto.aviso));

    if (vacio) {
        console.log(`   ℹ️  ${etiqueta}: el portal responde «${visto.aviso}»  [periodo consultado: ${visto.periodo || '?'}]`);
    } else if (visto.filas === 0) {
        console.log(`   ⚠️  ${etiqueta}: sin aviso del portal y sin filas en la tabla — puede que no alcanzara a cargar.  [periodo consultado: ${visto.periodo || '?'}]`);
    } else {
        console.log(`   ✓  ${etiqueta}: ${visto.filas} fila(s) de resumen, ${visto.enlaces} con enlace.  [periodo consultado: ${visto.periodo || '?'}]`);
    }

    return { ...visto, vacio };
}

async function matarPopups(page) {
    await page.evaluate(() => {
        const btns = document.querySelectorAll('.close, .modal-header button');
        btns.forEach(b => b.click());
    });
}

async function cerrarSesion(page) {
    await cerrarSesionSii(page, { timeout: 3000 });   // ver utils/siiSesion.js
}