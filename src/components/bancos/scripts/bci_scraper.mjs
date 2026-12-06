import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';

puppeteer.use(StealthPlugin());
const pausa = (ms) => new Promise(res => setTimeout(res, ms));

// Un marco que se cierra mientras la página navega lanza el error EN EL ACTO
// (no como promesa), así que `.catch()` no lo atrapa: botó la lectura del mes en
// curso el 04-12-2026. Toda lectura de marcos pasa por aquí.
const enMarco = async (leer, siFalla) => {
    try { return await leer(); } catch { return siFalla; }
};
const contenidoDe = (f) => enMarco(() => f.content(), '');

// Acepta las alertas del banco, UNA vez por pestaña: la misma sesión lee ahora
// dos pantallas (04-12-2026) y con dos oyentes el segundo fallaba («dialog
// already handled») y tumbaba el proceso.
const conAlertas = new WeakSet();
const aceptarAlertas = (page) => {
    if (conAlertas.has(page)) return;
    conAlertas.add(page);
    page.on('dialog', async (d) => {
        console.log(`[!] Alerta del banco: "${d.message()}"`);
        await d.accept().catch(() => {});
    });
};

// OCULTO EN EL SERVIDOR · 07-10-2026
// Decía «MODO FANTASMA PARA RAILWAY» pero lanzaba con headless: false: en un
// servidor sin pantalla el navegador no abre y el robot moría siempre. Misma
// regla que los robots del SII: oculto en producción o sin DISPLAY; visible en
// el computador para poder mirarlo (BANCO_HEADLESS=1 lo oculta también ahí).
export async function iniciarNavegador() {
    const sinPantalla = process.platform === 'linux' && !process.env.DISPLAY;
    const oculto = process.env.NODE_ENV === 'production' || sinPantalla || process.env.BANCO_HEADLESS === '1';
    return await puppeteer.launch({
        headless: oculto,
        args: ['--start-maximized', '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
        defaultViewport: oculto ? { width: 1600, height: 1000 } : null
    });
}

const RECHAZO = /(rut|clave|contrase[ñn]a|credenciales?)[^.\n]{0,40}(incorrect|inv[aá]lid|err[oó]ne|no coincide|bloquead)[a-z]*/i;

export async function loginBCI(page, rutCompleto, clave) {
    console.log(`\n[+] Cargando portal Bci Empresas...`);
    // Se espera el botón, no que la red se calle (04-12-2026): los rastreadores
    // de la portada no paran y la carga moría a los 30 s antes de ingresar.
    await page.goto('https://www.bci.cl/empresas', { waitUntil: 'domcontentloaded', timeout: 60000 });

    console.log('[-] Abriendo Banco en línea...');
    const selectorBoton = 'button.btn_login'; 
    await page.waitForSelector(selectorBoton, { visible: true, timeout: 30000 });
    await pausa(2000);
    await page.click(selectorBoton);

    console.log('[-] Esperando modal de login...');
    // Si el clic llegó antes de que la página lo escuchara, se repite una vez.
    await page.waitForSelector('#rut_aux', { visible: true, timeout: 10000 }).catch(() => page.click(selectorBoton));
    await page.waitForSelector('#rut_aux', { visible: true, timeout: 15000 });
    await pausa(1000);

    // EL RUT SE PERDÍA · 30-11-2026: escrito muy rápido, el campo (que se
    // formatea solo) quedaba vacío y «INGRESAR» seguía apagado. Ahora se hace
    // clic, se escribe a velocidad media y se comprueba que quedó; si no, se
    // vuelve a intentar. Igual con la clave.
    const escribir = async (selector, texto, esperado) => {
        for (let intento = 1; intento <= 3; intento++) {
            await page.click(selector, { clickCount: 3 }).catch(() => {});
            await page.keyboard.press('Backspace').catch(() => {});
            await page.type(selector, texto, { delay: 30 });
            await pausa(300);
            const valor = await page.$eval(selector, (e) => e.value || '').catch(() => '');
            if (esperado(valor)) return true;
            console.log(`[!] El campo ${selector} no quedó bien (intento ${intento}), reintentando...`);
        }
        return false;
    };
    const soloRut = (v) => String(v).replace(/[^0-9kK]/g, '').toUpperCase();
    console.log('[+] Ingresando credenciales...');
    if (!await escribir('#rut_aux', rutCompleto, (v) => soloRut(v) === soloRut(rutCompleto))) {
        throw new Error('No se pudo escribir el RUT en el formulario del banco.');
    }
    if (!await escribir('#clave_aux', clave, (v) => v.length === clave.length)) {
        throw new Error('No se pudo escribir la clave en el formulario del banco.');
    }

    console.log('[+] Haciendo clic en INGRESAR...');
    await page.focus('#clave_aux');
    await page.keyboard.press('Enter');

    await page.evaluate(() => {
        const elementos = Array.from(document.querySelectorAll('button, a, input[type="button"], input[type="submit"]'));
        const btnIngresar = elementos.find(el => (el.innerText || el.value || '').trim().toUpperCase() === 'INGRESAR');
        if (btnIngresar) btnIngresar.click();
    });
    
    await page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});

    // CLAVE RECHAZADA · 04-12-2026: el robot entra ahora 6 veces al día. Si la
    // clave cambió, insistir la bloquea: se avisa con una marca propia y la
    // descarga automática se detiene hasta que alguien la pruebe a mano.
    for (const f of page.frames()) {
        const texto = await enMarco(() => f.evaluate(() => document.body?.innerText || ''), '');
        const rechazo = texto.match(RECHAZO);
        if (rechazo) throw new Error(`CLAVE_RECHAZADA: ${rechazo[0].replace(/\s+/g, ' ').slice(0, 120)}`);
    }

    console.log('[-] Verificando pantalla de enrolamiento...');
    await pausa(2000); 
    try {
        const btnEnrolarLuego = '::-p-text(Enrolar Luego)';
        await page.waitForSelector(btnEnrolarLuego, { timeout: 5000 });
        await page.click(btnEnrolarLuego);
        console.log('[+] Enrolamiento saltado con éxito.');
        await page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 15000 }).catch(() => {});
    } catch (e) {
        console.log('[-] No apareció enrolamiento, continuando...');
    }
}

// `meses`: cuántos meses traer, del más nuevo hacia atrás (el selector del
// banco los lista así). Antes era siempre 1 —el actual— y si la última cartola
// cargada era de mayo, junio a septiembre no se descargaban nunca.
export async function extraerMovimientosBCI(page, meses = 1) {
    page.on('dialog', async dialog => {
        console.log(`\n[!] Alerta del banco interceptada: "${dialog.message()}"`);
        await dialog.accept(); 
    });

    console.log('\n[+] Esperando a que cargue el dashboard de cuentas...');
    await pausa(5000); 

    console.log('[-] Buscando la cuenta...');
    let clicExitoso = false;
    
    const buscarYClicarRUT = async (contexto) => {
        try {
            const links = await contexto.$$('a');
            for (const link of links) {
                const texto = await contexto.evaluate(el => el.textContent.trim(), link);
                if (texto.match(/\d{7,}/)) { 
                    console.log(`[+] ¡Haciendo clic en la cuenta: ${texto}!`);
                    await link.click();
                    return true;
                }
            }
        } catch (e) {}
        return false;
    };

    clicExitoso = await buscarYClicarRUT(page);
    if (!clicExitoso) {
        for (const frame of page.frames()) {
            clicExitoso = await buscarYClicarRUT(frame);
            if (clicExitoso) break;
        }
    }

    if (clicExitoso) {
        await pausa(5000); 
    } else {
        console.log('[!] No se encontró el número de cuenta. Asumiendo que ya estamos en la vista...');
    }

    console.log('[-] Buscando el menú lateral "Movimientos Históricos"...');
    let marcoPrincipal = page;
    let encontroMenu = false;
    const selectorMenu = 'a[href*="inicioMovimientosHistoricos.do"]';

    for (const frame of page.frames()) {
        try {
            const link = await frame.$(selectorMenu);
            if (link) {
                console.log('[+] ¡Enlace de Movimientos Históricos encontrado!');
                await Promise.all([
                    frame.waitForNavigation({ waitUntil: 'networkidle2', timeout: 15000 }).catch(() => {}),
                    link.click()
                ]);
                marcoPrincipal = frame; 
                encontroMenu = true;
                break;
            }
        } catch (e) {}
    }

    if (!encontroMenu) {
        console.log('[-] No se pudo hacer clic normal, intentando inyección JS...');
        for (const frame of page.frames()) {
            const clickJS = await frame.evaluate((sel) => {
                const a = document.querySelector(sel);
                if (a) { a.click(); return true; }
                return false;
            }, selectorMenu);
            if (clickJS) {
                marcoPrincipal = frame;
                await pausa(4000);
                break;
            }
        }
    }

    console.log('[-] Esperando el selector de meses...');
    await pausa(3000);
    
    let marcoContenido = page.frames().find(f => f.url().includes('inicioMovimientosHistoricos.do')) || marcoPrincipal;
    const selectorDropdown = 'select[name="periodoSeleccionado"]';

    try {
        await marcoContenido.waitForSelector(selectorDropdown, { timeout: 15000 });
    } catch (e) {
        marcoContenido = page;
        await marcoContenido.waitForSelector(selectorDropdown, { timeout: 10000 }).catch(()=>{});
    }

    const opcionesMeses = await marcoContenido.$$eval(`${selectorDropdown} option`, options => {
        return options
            .map(option => ({ text: option.innerText.trim(), value: option.value }))
            .filter(opt => opt.value !== '-1'); 
    });

    // Los primeros `meses` de la lista (el primero es el mes actual).
    const cuantos = Math.max(1, Math.min(12, Number(meses) || 1));
    const mesActual = opcionesMeses.slice(0, cuantos);
    console.log(`[+] Extrayendo ${mesActual.length} mes(es): ${mesActual.map((m) => m.text).join(', ') || 'No encontrado'}`);
    
    let movimientosPorMes = {};

    // ITERAMOS SOLO SOBRE EL MES ACTUAL
    for (const mes of mesActual) {
        console.log(`\n--- 📅 Consultando: ${mes.text} ---`);
        
        movimientosPorMes[mes.text] = [];
        
        await marcoContenido.select(selectorDropdown, mes.value); 
        await pausa(2000); 
        
        await marcoContenido.evaluate(() => {
            const btnBuscar = Array.from(document.querySelectorAll('button, input, a')).find(el => el.textContent.trim() === 'Buscar' || el.value === 'Buscar');
            if (btnBuscar) btnBuscar.click();
        });
        
        await marcoContenido.waitForSelector('table', { timeout: 15000 }).catch(()=>{});
        await pausa(2500); 

        let hayMasPaginas = true;
        let paginaActual = 1;

        while (hayMasPaginas) {
            console.log(`[-] Extrayendo datos de la página ${paginaActual}...`);
            
            const movimientosPagina = await marcoContenido.$$eval('table tr', (rows) => {
                let data = [];
                for (let i = 1; i < rows.length; i++) {
                    const celdas = rows[i].querySelectorAll('td');
                    if (celdas.length >= 6 && !celdas[0].innerText.includes('Fecha')) { 
                        data.push({
                            fecha: celdas[0].innerText.trim(),
                            oficina: celdas[1].innerText.trim(),
                            movimiento: celdas[2].innerText.trim(),
                            documento: celdas[3].innerText.trim(),
                            cargo: parseInt(celdas[4].innerText.replace(/\D/g, '')) || 0,
                            abono: parseInt(celdas[5].innerText.replace(/\D/g, '')) || 0,
                            saldo: parseInt(celdas[6] ? celdas[6].innerText.replace(/\D/g, '') : '0') || 0
                        });
                    }
                }
                return data;
            });

            movimientosPorMes[mes.text].push(...movimientosPagina);
            console.log(`    -> Extraídos ${movimientosPagina.length} movimientos.`);
            
            try {
                const btnSiguienteExiste = await marcoContenido.evaluate(() => {
                    const elements = Array.from(document.querySelectorAll('a, button, span'));
                    const btn = elements.find(el => el.textContent.trim() === 'Siguiente >' && el.offsetParent !== null);
                    if (btn && !btn.className.includes('disabled')) { 
                        btn.click();
                        return true;
                    }
                    return false;
                });

                if (btnSiguienteExiste) {
                    await pausa(3000); 
                    paginaActual++;
                } else {
                    hayMasPaginas = false;
                }
            } catch (e) { 
                hayMasPaginas = false; 
            }
        }
        
        console.log('[-] Refrescando la vista...');
        try {
            const btnMenu = await marcoContenido.$(selectorMenu);
            if (btnMenu) {
                await btnMenu.click();
                await pausa(3000);
            }
        } catch (e) {}
    }

    return movimientosPorMes;
}

export async function cerrarSesionBCI(page) {
    console.log(`\n🚪 Cerrando sesión en Bci...`);
    try {
        if (page && !page.isClosed()) {
            await page.evaluate(() => {
                const botones = Array.from(document.querySelectorAll('a, button, span'));
                const btnSalir = botones.find(el => el.textContent.trim().toLowerCase().includes('cerrar sesión') || el.textContent.trim().toLowerCase().includes('salir'));
                if (btnSalir) btnSalir.click();
            });
            await pausa(3000);
        }
    } catch (e) {}
}
// =============================================================================
// BCIEXPRESS · 30-11-2026
// BCI cambió el portal: ya no existe «Movimientos Históricos» (el robot de arriba
// terminaba con 0 meses y sin error). La cartola con el NOMBRE de quien
// transfiere («TRANSFER DE JOSE MARTINEZ», «ABONO TERCEROS 15620041-7 …») está
// en «Cartola Período Anterior»; «Movimientos por Fecha» solo dice «Abono
// Cuenta Bci» y no sirve para conciliar.
// =============================================================================
const limpiarCelda = (s) => String(s ?? '')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
const monto = (s) => parseInt(String(s || '').replace(/\D/g, ''), 10) || 0;

/**
 * Lee el HTML de una cartola de cuenta corriente de BCIExpress (Período
 * Anterior o Histórica). Devuelve { periodo, movimientos: [{ fecha 'DD-MM-AAAA',
 * oficina, movimiento, documento, cargo, abono, saldo }] }.
 * Las celdas vacías de la tabla se saltan; cargo y abono se distinguen por la
 * columna en que cae el monto (la tabla trae columnas de relleno).
 */
export function leerCartolaBciExpress(html) {
    const filas = [...String(html).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
        .map((m) => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => limpiarCelda(c[1])));
    const encabezado = filas.find((r) => r.includes('DESCRIPCION') && r.some((c) => /SALDO/.test(c)));
    const periodo = (filas.find((r) => r.includes('PERIODO')) || []).find((c) => /\d{2}-\d{2}-\d{4} al/.test(c)) || null;
    const movimientos = [];
    for (const r of filas) {
        if (!/^\d{2}\/\d{2}\/\d{4}$/.test(r[0]) || r.length < 7) continue;
        // [fecha, sucursal, descripción, documento, '', cargo, '', abono, '', saldo]
        // Con encabezado de 7 columnas: cargo, abono y saldo son las 3 últimas
        // posiciones con contenido o no, en el orden de la tabla.
        const resto = r.slice(4);
        const saldo = monto(resto.at(-1));
        // El monto que no es el saldo: si cae antes de la mitad es cargo.
        const medio = resto.slice(0, -1);
        const idx = medio.findIndex((c) => /\d/.test(c));
        const valor = idx >= 0 ? monto(medio[idx]) : 0;
        const esCargo = idx >= 0 && idx < medio.length / 2;
        movimientos.push({
            fecha: r[0].replace(/\//g, '-'),
            oficina: r[1],
            movimiento: r[2],
            documento: r[3] || '0',
            cargo: esCargo ? valor : 0,
            abono: esCargo ? 0 : valor,
            saldo,
        });
    }
    return { periodo, encabezado: Boolean(encabezado), movimientos };
}

/** El número de la cuenta corriente (el banco lo llama `objeto`). */
export async function numeroCuentaBciExpress(page) {
    await page.goto('https://bel.bci.cl/belwls/obtieneCtasCtes?MENU=MENU_ITEMS_CUENTAS_CORRIENTES_0&TICU=CCT', { waitUntil: 'networkidle2', timeout: 45000 });
    await pausa(2500);
    for (const f of page.frames()) {
        const n = await enMarco(() => f.evaluate(() => document.homeForm?.objeto?.value || document.querySelector('input[name=cta]')?.value || ''), '');
        if (/^\d{6,}$/.test(String(n).trim())) return String(n).trim();
    }
    throw new Error('No se encontró el número de la cuenta corriente en BCIExpress.');
}

/**
 * Abre «Cartola Período Anterior» (la última cartola cerrada, con el nombre de
 * quien transfiere) y la lee. `verSegundos` > 0: recorre la tabla despacio en
 * pantalla, para mirarla en vivo.
 */
export async function extraerPeriodoAnteriorBCI(page, { verSegundos = 0, cuenta: cuentaConocida = null } = {}) {
    aceptarAlertas(page);
    // Con el número conocido se va DIRECTO al link, sin pasar por la lista de
    // cuentas (pasar por ahí cambia lo que muestra después). Solo se busca si falta.
    let cuenta = String(cuentaConocida || '').replace(/[^0-9]/g, '');
    if (!cuenta) {
        console.log('[-] Buscando el número de cuenta...');
        cuenta = await numeroCuentaBciExpress(page);
    }
    // EL MISMO CAMINO DE LA PRUEBA QUE FUNCIONÓ (30-11-2026): esperar a que el
    // banco termine de cargar la empresa tras el ingreso, pasar por «Movimientos
    // por Fecha» y recién ahí ir a la cartola. Yendo directo apenas se entraba,
    // la cartola salía sin tabla (0 movimientos).
    console.log('[-] Esperando que el banco cargue la empresa...');
    await pausa(6000);
    // Tras el ingreso el banco a veces reemplaza la pestaña: se sigue con la
    // que esté viva, y se espera la pantalla de inicio (vistaSelectorConvenio).
    const viva = async () => {
        const ok = await page.evaluate(() => true).catch(() => false);
        if (ok) return page;
        const abiertas = (await page.browser().pages()).filter((p) => !p.isClosed());
        return abiertas.at(-1) || page;
    };
    for (let i = 0; i < 10; i++) {
        page = await viva();
        if (/vistaSelectorConvenio|panoramaglobal|bciexpress/i.test(page.url())) break;
        await pausa(2000);
    }
    console.log(`[-] Pantalla tras el ingreso: ${page.url().split('?')[0]}`);
    if (process.env.BANCO_CAPTURA_DIR) {
        await page.screenshot({ path: `${process.env.BANCO_CAPTURA_DIR}/bci_tras_ingreso_${Date.now()}.png` }).catch(() => {});
    }
    console.log(`[+] Cuenta corriente ${cuenta}. Pasando por «Movimientos por Fecha»...`);
    await page.goto(`https://bel.bci.cl/cuentaswls/nuevasCartolasStruts/ConsultaCartolaPorFechaAction.do?MENU=MENU_ITEMS_CUENTAS_CORRIENTES_8&accion=cartolaXFechaIndex&objeto=${cuenta}&paso=1&codProducto=Prod21&codServicio=x03ope&glosaLog=Consulta_Cartola_por_Fecha`,
        { waitUntil: 'networkidle2', timeout: 45000 }).catch((e) => console.log(`[!] Movimientos por Fecha: ${e.message}`));
    await pausa(4000);
    console.log('[+] Abriendo «Cartola Período Anterior»...');
    await page.goto(`https://bel.bci.cl/belwls/consultaCartolaPerAnterior?MENU=MENU_ITEMS_CUENTAS_CORRIENTES_4&objeto=${cuenta}&codProducto=Prod21&codServicio=X73OPE&glosaLog=consultar_cartola_periodo_anterior`,
        { waitUntil: 'networkidle2', timeout: 45000 });
    // El marco de la cartola llega después de la página y a veces se recarga:
    // se busca de nuevo en cada vuelta hasta que la tabla aparezca (máx. 40 s).
    // Se lee el marco QUE TIENE LA TABLA. Antes se elegía por la dirección
    // (/perant/), que también calza con la página contenedora
    // «consultaCartolaPerAnterior» (496 bytes, sin tabla): 0 movimientos aunque
    // la cartola estaba en pantalla.
    let marcoTabla = null;
    const marcoCartola = () => (marcoTabla && !marcoTabla.detached ? marcoTabla : null)
        || page.frames().find((f) => f.name() === 'content') || page.mainFrame();
    let leido = { periodo: null, movimientos: [] };
    for (let i = 0; i < 20 && !leido.movimientos.length; i++) {
        await pausa(2000);
        for (const f of page.frames()) {
            const html = await contenidoDe(f);
            if (!/DESCRIPCION/.test(html)) continue;
            const r = leerCartolaBciExpress(html);
            if (r.movimientos.length) { leido = r; marcoTabla = f; break; }
        }
    }
    console.log(`[+] Cartola ${leido.periodo || '(sin período)'}: ${leido.movimientos.length} movimientos.`);
    // Sin tabla: guardar lo que mostró el banco para saber qué pidió.
    if (!leido.movimientos.length && process.env.BANCO_CAPTURA_DIR) {
        const base = `${process.env.BANCO_CAPTURA_DIR}/bci_sin_tabla_${Date.now()}`;
        await page.screenshot({ path: `${base}.png`, fullPage: true }).catch(() => {});
        const fs = await import('fs/promises');
        await fs.writeFile(`${base}.html`, await marcoCartola().content().catch(() => '')).catch(() => {});
        console.log(`[!] Sin tabla: captura en ${base}.png`);
    }
    if (verSegundos > 0) {
        console.log(`[👀] Modo en vivo: recorriendo la cartola ${verSegundos} s...`);
        const pasos = Math.max(1, Math.floor(verSegundos / 2));
        for (let i = 0; i <= pasos; i++) {
            await marcoCartola().evaluate((p) => {
                const alto = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
                window.scrollTo({ top: (alto * p), behavior: 'smooth' });
            }, i / pasos).catch(() => {});
            await pausa(2000);
        }
    }
    return { cuenta, ...leido };
}

// =============================================================================
// EL MES EN CURSO: «MOVIMIENTOS DESDE ÚLTIMA CARTOLA» · 04-12-2026
// -----------------------------------------------------------------------------
// Felipe: «para sacar el mes anterior está bueno, pero falta este mes y no hay
// info». «Período Anterior» solo muestra cartolas CERRADAS; lo de hoy está en
// esta otra pantalla. Dirección directa → Error 500 (30-11); entrando por la
// función del menú, como una persona, carga bien.
//
// Trae fecha, glosa, N° de documento y monto, pero NO el saldo fila por fila:
// se calcula desde el «Saldo Última Cartola» y tiene que terminar en el «Saldo
// Contable» que muestra el banco (`cuadra`).
// =============================================================================
const isoDeDma = (f) => {
    const m = String(f || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
};
const montoConSigno = (s) => {
    const t = limpiarCelda(s);
    return (/-/.test(t) ? -1 : 1) * monto(t);
};

/**
 * Lee el HTML de «Movimientos desde Última Cartola». null si no es esa pantalla.
 * Devuelve { cierre: 'AAAA-MM-DD', folio, saldoCierre, saldoContable, cuadra,
 * movimientos } con los movimientos en la misma forma que la cartola.
 */
export function leerMovimientosEnCurso(html) {
    const t = String(html).replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
    const dato = (etiqueta) => {
        const m = t.match(new RegExp(`<td[^>]*>\\s*${etiqueta}\\s*</td>\\s*<td[^>]*>([\\s\\S]*?)</td>`, 'i'));
        return m ? limpiarCelda(m[1]) : null;
    };
    const ultima = '(?:Ú|&Uacute;|U)ltima Cartola';
    const cierre = isoDeDma(dato(`Fecha ${ultima}`));
    const saldoTexto = dato(`Saldo ${ultima}`);
    if (!cierre || !saldoTexto) return null;
    const saldoCierre = montoConSigno(saldoTexto);
    const contable = dato('Saldo Contable');
    let saldo = saldoCierre;
    const movimientos = [];
    for (const [, fila] of t.matchAll(/<tr[^>]*>((?:(?!<tr)[\s\S])*?)<\/tr>/gi)) {
        const celdas = [...fila.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]);
        // [fecha, descripción, documento, cargo (negativo), abono]
        if (celdas.length !== 5 || !/^\d{2}\/\d{2}\/\d{4}$/.test(limpiarCelda(celdas[0]))) continue;
        const cargo = monto(celdas[3].replace(/<[^>]+>/g, ''));
        const abono = monto(celdas[4].replace(/<[^>]+>/g, ''));
        if (!cargo && !abono) continue;
        saldo += abono - cargo;
        // El documento lo escribe un script; queda en el id del div.
        const doc = (celdas[2].match(/id="div_(\d+)"/i) || [])[1] || limpiarCelda(celdas[2]);
        movimientos.push({
            fecha: limpiarCelda(celdas[0]).replace(/\//g, '-'),
            oficina: '',
            movimiento: limpiarCelda(celdas[1]),
            // 1116 y 1117 son códigos del banco mientras no asigna el número: como
            // documento, el motor de pagos los leería como el folio de una factura.
            documento: /^0*\d{1,5}$/.test(doc) ? '0' : String(doc).replace(/^0+(?=\d)/, '') || '0',
            cargo, abono, saldo,
        });
    }
    const saldoContable = contable === null ? null : montoConSigno(contable);
    return {
        cierre, folio: dato(`Folio ${ultima}`), saldoCierre, saldoContable,
        cuadra: saldoContable === null || saldoContable === saldo, movimientos,
    };
}

/** Abre «Movimientos desde Última Cartola» por el menú del banco y la lee. null si no cargó. */
export async function extraerEnCursoBCI(page, cuenta) {
    aceptarAlertas(page);
    // El menú vive en las pantallas de cuenta corriente: se pasa por una.
    await page.goto(`https://bel.bci.cl/cuentaswls/nuevasCartolasStruts/ConsultaCartolaPorFechaAction.do?MENU=MENU_ITEMS_CUENTAS_CORRIENTES_8&accion=cartolaXFechaIndex&objeto=${cuenta}&paso=1&codProducto=Prod21&codServicio=x03ope&glosaLog=Consulta_Cartola_por_Fecha`,
        { waitUntil: 'networkidle2', timeout: 45000 }).catch((e) => console.log(`[!] Movimientos por Fecha: ${e.message}`));
    console.log('[+] Abriendo «Movimientos desde Última Cartola»...');
    let abierta = false;
    for (let i = 0; i < 10 && !abierta; i++) {
        await pausa(1500);
        for (const f of page.frames()) {
            abierta = await enMarco(() => f.evaluate((c) => {
                const n = Object.getOwnPropertyNames(window).find((k) => /movimientos_desde_ultima_cartola/.test(k));
                if (!n) return false;
                setTimeout(() => window[n](c), 0);     // responde antes de que la página navegue
                return true;
            }, cuenta), false);
            if (abierta) break;
        }
    }
    if (!abierta) { console.log('[!] No apareció el menú de cuentas corrientes.'); return null; }
    for (let i = 0; i < 20; i++) {
        await pausa(2000);
        for (const f of page.frames()) {
            // El banco manda la página por partes: se espera a que esté completa.
            const lista = await enMarco(() => f.evaluate(() => document.readyState === 'complete'), false);
            const r = lista ? leerMovimientosEnCurso(await contenidoDe(f)) : null;
            if (r) {
                console.log(`[+] En curso desde el cierre ${r.cierre} (folio ${r.folio}): ${r.movimientos.length} movimientos${r.cuadra ? ', cuadra con el saldo del banco' : ' · NO cuadra con el saldo del banco'}.`);
                return r;
            }
        }
    }
    console.log('[!] «Movimientos desde Última Cartola» no cargó.');
    return null;
}

/** Espera a que el banco cargue la empresa tras el ingreso; devuelve la pestaña viva. */
export async function esperarIngresoBCI(page) {
    await pausa(6000);
    for (let i = 0; i < 10; i++) {
        const viva = await page.evaluate(() => true).catch(() => false);
        if (!viva) page = (await page.browser().pages()).filter((p) => !p.isClosed()).at(-1) || page;
        if (/bel\.bci\.cl/i.test(page.url())) return page;
        await pausa(2000);
    }
    throw new Error(`El banco no completó el ingreso (${page.url().split('?')[0]}).`);
}

// =============================================================================
// CARTOLA HISTÓRICA, FOLIO POR FOLIO · 30-11-2026
// BCI cierra dos cartolas al mes (≈ día 20 y fin de mes); cada una es un folio.
// «Período Anterior» solo muestra la última: para los meses de atrás hay que
// abrir la Histórica, elegir el año, marcar el folio y consultar, de a uno.
// OJO: el banco avisa «0,025 UF por consulta» en esta pantalla.
// =============================================================================
const URL_HISTORICA = (cuenta) => `https://bel.bci.cl/cuentaswls/FoliosCartolaHistorica?MENU=MENU_ITEMS_CUENTAS_CORRIENTES_5&objeto=${cuenta}&codProducto=Prod21&codServicio=x05ope&glosaLog=Cartola_Historica_CCT&tipcar=CCT`;

const marcoCon = async (page, selector, intentos = 15) => {
    for (let i = 0; i < intentos; i++) {
        for (const f of page.frames()) {
            if (await enMarco(() => f.$(selector), null)) return f;
        }
        await pausa(1500);
    }
    return null;
};

/** Abre la Histórica del año y devuelve la lista de folios [{ folio, fecha 'DD/MM/AAAA' }]. */
export async function listarFoliosBCI(page, cuenta, anio) {
    await page.goto(URL_HISTORICA(cuenta), { waitUntil: 'networkidle2', timeout: 45000 });
    const form = await marcoCon(page, 'select[name=fini_anno]');
    if (!form) throw new Error('No apareció la Cartola Histórica.');
    await form.evaluate((a) => { document.querySelector('select[name=fini_anno]').value = String(a); doCargar(); }, anio);
    await pausa(3000);
    const lista = await marcoCon(page, 'input[name=his]');
    if (!lista) return { marco: null, folios: [] };
    const folios = await lista.$$eval('input[name=his]', (els) => els.map((e) => {
        const m = (e.getAttribute('onclick') || '').match(/"(\d+)"\s*,\s*"(\d{2}\/\d{2}\/\d{4})"|&quot;(\d+)&quot;,&quot;(\d{2}\/\d{2}\/\d{4})/);
        const fecha = m ? (m[2] || m[4]) : '';
        return { folio: e.value, fecha };
    }));
    return { marco: lista, folios };
}

/**
 * Trae los folios del año cuya fecha de cierre es POSTERIOR a `desde`
 * ('AAAA-MM-DD'), del más antiguo al más nuevo. Devuelve
 * [{ folio, fecha, periodo, movimientos }].
 */
export async function extraerHistoricaBCI(page, { cuenta, anio, desde = null, verSegundos = 0, soloFolios = null } = {}) {
    aceptarAlertas(page);
    const aIso = (f) => f.split('/').reverse().join('-');
    const { folios } = await listarFoliosBCI(page, cuenta, anio);
    const pendientes = folios.filter((f) => (soloFolios ? soloFolios.includes(f.folio) : (!desde || aIso(f.fecha) > desde)));
    console.log(`[+] ${folios.length} folios en ${anio}; se traen ${pendientes.length}: ${pendientes.map((f) => `${f.folio} (${f.fecha})`).join(', ') || 'ninguno'}`);
    const salida = [];
    for (const f of pendientes) {
        console.log(`\n--- 📄 Folio ${f.folio} (cierre ${f.fecha}) ---`);
        const { marco } = await listarFoliosBCI(page, cuenta, anio);   // volver a la lista cada vez
        if (!marco) throw new Error('Se perdió la lista de folios.');
        await marco.evaluate((folio) => {
            const r = [...document.querySelectorAll('input[name=his]')].find((e) => e.value === folio);
            r.checked = true; r.click();
            doAceptar();
        }, f.folio);
        let leido = { periodo: null, movimientos: [] };
        for (let i = 0; i < 20 && !leido.movimientos.length; i++) {
            await pausa(2000);
            for (const fr of page.frames()) {
                const html = await contenidoDe(fr);
                if (/DESCRIPCION/.test(html) && /SALDO/.test(html)) { leido = leerCartolaBciExpress(html); if (leido.movimientos.length) break; }
            }
        }
        console.log(`[+] Folio ${f.folio}: período ${leido.periodo || '?'} · ${leido.movimientos.length} movimientos.`);
        if (verSegundos > 0) {
            for (const fr of page.frames()) {
                await fr.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })).catch(() => {});
            }
            await pausa(Math.min(verSegundos, 10) * 1000);
        }
        salida.push({ ...f, ...leido });
    }
    return salida;
}
