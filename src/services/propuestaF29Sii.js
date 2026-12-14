// ============================================================================
// ROBOT · PROPUESTA F29 DEL SII · 14-12-2026
// ----------------------------------------------------------------------------
// Hace lo que el equipo hace a mano en «Declarar y Pagar F29»
// (www4.sii.cl/propuestaf29ui/internet/), hasta GUARDAR el formulario, nunca más:
//
//   1. Entra con el RUT de la empresa y su «Clave SII · Empresa».
//   2. Elige el período (Mes y Año) y «Aceptar».
//   3. Lee los asistentes de cálculo (PPM, Boletas, Honorarios: Realizado / No)
//      y entra a cada uno: el PPM se ACEPTA («Aceptar PPMO Neto Determinado»);
//      los demás se leen y se sale con Volver / se cierra su ventana.
//   4. «Continuar» → ventana «IMPORTANTE» → marca «Confirmar que no hay
//      información adicional a incorporar» → «Confirmar que no debo complementar».
//   5. Cierra los avisos («Atención», «ADVERTENCIA») y lee la propuesta:
//      el mensaje («…pago de impuestos por $3.836…») y cada línea con su código.
//   6. «Guardar Formulario» (Felipe, 14-12-2026: «jamás se envía, solo se
//      guarda el formulario»).
//
// NUNCA aprieta «Enviar Declaración» ni nada de pagar: `clicPorTexto` se niega
// (BOTON_PROHIBIDO), «Guardar Formulario» tiene su propia función que solo
// aprieta ese botón, y además se cortan las peticiones que no son GET a
// direcciones de envío o pago. Enviar la declaración sigue siendo de una
// persona, en el SII.
//
// Variables opcionales, para la primera vez contra el portal real:
//   SII_PROPUESTA_DEBUG=1  guarda el HTML y una captura de cada paso en la
//                          carpeta temporal del sistema (dice dónde por consola).
//   SII_PAUSA_PASOS=5000   se detiene 5 s después de cada paso, para mirarlo.
//   SII_PAUSA_CLIC=3000    espera tras cada clic antes de mirar la página (1,5 s
//                          si no se pone): la aplicación del SII se pega si se
//                          la apura.
//   SII_SLOWMO / SII_HEADLESS  igual que el robot del RCV.
// ============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lanzarNavegadorSii, entrarAlSii } from '../components/contabilidad/scripts/sincronizador_sii.mjs';
import { cerrarNavegador } from '../components/facturacion/scripts/cerrarNavegador.mjs';
import { cerrarSesionSii } from '../utils/siiSesion.js';
import { conCandadoSii } from '../utils/candadoSii.js';
import { BOTON_PROHIBIDO, leerLineasPropuesta, totalDelMensaje, leerAsistentes } from '../lib/propuestaF29.js';

export const URL_PROPUESTA_F29 = 'https://www4.sii.cl/propuestaf29ui/internet/';
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'];
const ESPERA_MS = 45000;
const pausa = (ms) => new Promise(r => setTimeout(r, ms));

// El SII no deja hacer la propuesta: ya hay una declaración del período, o el
// contribuyente no puede usar el servicio. Se devuelve el texto tal cual.
const YA_DECLARADO = /ya (existe|fue presentada|presentaste|se encuentra)|declaraci[oó]n (vigente|presentada)|ya ha(s)? declarado/i;

// ----------------------------------------------------------------------------
// PASOS EN LA PÁGINA · exportados para probarlos contra una copia local
// (qa/casos/propuesta-f29.test.mjs) sin entrar al SII.
// ----------------------------------------------------------------------------

/**
 * Clic en el botón o enlace VISIBLE cuyo texto es exactamente uno de `textos`.
 * Nunca en uno prohibido, aunque se lo pidan. Devuelve el texto clicado o null.
 */
export async function clicPorTexto(page, textos, dentroDe = null) {
    const prohibidos = textos.filter(t => BOTON_PROHIBIDO.test(t));
    if (prohibidos.length) throw new Error(`El robot no aprieta «${prohibidos[0]}»: declarar lo hace una persona.`);
    return page.evaluate((buscados, patron, contenedor) => {
        const prohibido = new RegExp(patron, 'i');
        const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const visible = (el) => {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
        };
        const raiz = contenedor ? [...document.querySelectorAll(contenedor)].filter(visible).pop() : document;
        if (!raiz) return null;
        const candidatos = [...raiz.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]')]
            .filter(visible);
        for (const b of buscados.map(norm)) {
            const el = candidatos.find(e => norm(e.innerText || e.value) === b);
            if (el) {
                if (prohibido.test(el.innerText || el.value)) return null;
                el.click();
                return el.innerText || el.value;
            }
        }
        return null;
    }, textos, BOTON_PROHIBIDO.source, dentroDe);
}

/** Espera a que aparezca alguno de los textos. Devuelve cuál, o null. */
async function esperarTexto(page, patrones, timeout = ESPERA_MS) {
    try {
        const h = await page.waitForFunction((fuentes) => {
            const t = document.body?.innerText || '';
            const i = fuentes.findIndex(f => new RegExp(f, 'i').test(t));
            return i >= 0 ? i + 1 : false;
        }, { timeout, polling: 500 }, patrones.map(p => p.source));
        return patrones[(await h.jsonValue()) - 1];
    } catch { return null; }
}

/**
 * Espera a que la aplicación del SII termine de cargar: sin «Cargando la
 * aplicación» a la vista y sin plantillas sin llenar ({{rutCompleto}}). Antes de
 * eso la página muestra TODAS sus opciones a la vez (prueba en vivo del
 * 14-12-2026, Entre Planchas): «Existe una declaración vigente» incluida.
 */
// Tiene que verse cargada TRES veces seguidas (1,5 s): un instante «cargado»
// puede ser la página anterior, todavía en pantalla (prueba en vivo 14-12-2026).
async function esperarCarga(page, timeout = ESPERA_MS) {
    const ok = await page.waitForFunction(() => {
        const t = document.body?.innerText || '';
        // La página COMPLETA (Felipe): cargada según el navegador y con TODOS sus
        // estilos aplicados. A medio cargar se ve en letra Times y botones grises.
        const estilos = [...document.querySelectorAll('link[rel=stylesheet]')].every(l => l.sheet);
        const lista = document.readyState === 'complete' && estilos
            && t.length > 50 && !/\{\{/.test(t) && !/cargando la aplicaci/i.test(t);
        window.__cargaSeguida = lista ? (window.__cargaSeguida || 0) + 1 : 0;
        return window.__cargaSeguida >= 3;
    }, { timeout, polling: 500 }).then(() => true).catch(() => false);
    if (!ok) throw new Error('El SII no terminó de cargar la página (se quedó en «Cargando la aplicación»). Intenta de nuevo en unos minutos.');
}

/**
 * La aplicación del SII a veces se queda pegada en «Cargando la aplicación»
 * (#/guardada, 14-12-2026: 2 de 3 veces). Como haría una persona: se recarga
 * UNA vez (F5) y se vuelve a esperar.
 */
async function cargaORecarga(page) {
    try {
        await esperarCarga(page, 30000);
    } catch {
        console.warn('⚠️  [Propuesta F29] La página se quedó en «Cargando la aplicación»: se recarga una vez.');
        await page.reload({ waitUntil: 'networkidle2' }).catch(() => {});
        await esperarCarga(page);
    }
}

/**
 * Clic y esperar a que la página CAMBIE (otra dirección, otro texto o una
 * página nueva) y termine de cargar. Sin esto, la página anterior —ya cargada—
 * pasaba por la nueva.
 */
export async function clicYEsperar(page, textos, dentroDe = null) {
    const antes = await page.evaluate(() => {
        window.__marcaRobot = true;
        window.__cargaSeguida = 0;
        return { h: location.hash, t: (document.body?.innerText || '').slice(0, 1500) };
    });
    const clicado = await clicPorTexto(page, textos, dentroDe);
    if (!clicado) return null;
    await pausa(parseInt(process.env.SII_PAUSA_CLIC) || 1500);
    await page.waitForFunction((h, t) => !window.__marcaRobot || location.hash !== h
        || (document.body?.innerText || '').slice(0, 1500) !== t,
    { timeout: 20000, polling: 300 }, antes.h, antes.t).catch(() => {});
    await cargaORecarga(page);
    return clicado;
}

// «Tienes información guardada en el SII»: alguien ya guardó un F29 de este mes
// en el SII. Decisión de Felipe (14-12-2026): se elige «Declara tu F29», que arma
// la propuesta con los datos de hoy. Si dice «declaración vigente», se detiene.
const GUARDADA = /tienes informaci[oó]n guardada/i;

/** Las opciones que el SII ofrece en la pantalla «información guardada» (las visibles). */
const opcionesGuardada = (page) => page.evaluate(() => [...document.querySelectorAll('li, a, button')]
    .filter(e => e.getBoundingClientRect().width > 0)
    .map(e => (e.innerText || '').split('\n')[0].trim())
    .filter(t => /declara tu f29|declaraci[oó]n vigente|declaraci[oó]n guardada|intentos de declaraci[oó]n/i.test(t))
    .filter((t, i, a) => a.indexOf(t) === i));

/** Primeras líneas con sentido de la pantalla: para explicar por qué se detuvo. */
const lineasDePantalla = (page) => page.evaluate(() => (document.body?.innerText || '')
    .split('\n').map(l => l.trim()).filter(l => l.length > 25).slice(0, 4).join(' · '));

/** Paso 2: Mes y Año por el TEXTO de la opción, y «Aceptar». */
export async function elegirPeriodo(page, mes, anio) {
    const listo = await page.waitForFunction(() => document.querySelectorAll('select').length >= 2,
        { timeout: ESPERA_MS, polling: 500 }).then(() => true).catch(() => false);
    if (!listo) throw new Error(`El SII no mostró la elección del período. Pantalla: ${await lineasDePantalla(page)}`);
    const r = await page.evaluate((nombreMes, anioTxt) => {
        const norm = (t) => String(t || '').trim().toLowerCase();
        const poner = (pred) => {
            for (const s of document.querySelectorAll('select')) {
                const i = [...s.options].findIndex(o => pred(norm(o.text)));
                if (i >= 0) {
                    s.selectedIndex = i;
                    s.dispatchEvent(new Event('input', { bubbles: true }));
                    s.dispatchEvent(new Event('change', { bubbles: true }));
                    return s.options[i].text.trim();
                }
            }
            return null;
        };
        return { mes: poner(t => t === nombreMes), anio: poner(t => t === anioTxt) };
    }, MESES[mes - 1], String(anio));
    if (!r.mes || !r.anio) throw new Error(`El SII no ofrece el período ${MESES[mes - 1]} ${anio} para declarar.`);
    await pausa(400);
    if (!await clicYEsperar(page, ['Aceptar'])) throw new Error('No se encontró el botón «Aceptar» del período.');
}

/** Paso 3: los asistentes de cálculo. */
export async function leerAsistentesDePagina(page) {
    const pares = await page.evaluate(() => {
        const out = [];
        // Solo lo VISIBLE: el SII tiene las dos versiones («Realizado» y «No
        // Realizado») de cada asistente y oculta una (ng-hide).
        const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const hojas = [...document.querySelectorAll('body *')]
            .filter(e => e.children.length <= 1 && /^\s*(no\s+)?realizado\s*$/i.test(e.textContent || '') && visible(e));
        for (const h of hojas) {
            const estado = h.textContent.trim();
            // Se sube hasta el contenedor que también tiene el nombre del asistente.
            let p = h.parentElement;
            while (p && (p.innerText || '').replace(/\s+/g, ' ').trim().length <= estado.length + 3) p = p.parentElement;
            if (!p) continue;
            // El nombre es el ENLACE del asistente, entero: el SII corta algunos
            // con un salto de línea («Boletas de Ventas y<br>Servicios»).
            const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim();
            const enlace = [...p.querySelectorAll('a, strong')].map(e => limpio(e.innerText))
                .find(t => t.length > 3 && !/^(no\s+)?realizado$/i.test(t));
            // Si no hay enlace: la primera línea (las celdas vienen separadas por tabulador).
            const nombre = enlace || (p.innerText || '').split(/[\n\t]/).map(l => l.trim())
                .find(l => l && !/^(no\s+)?realizado$/i.test(l) && l !== '+') || '';
            out.push({ nombre, estado });
        }
        return out;
    });
    return leerAsistentes(pares);
}

const MODAL = '.modal-dialog, [role=dialog]';
const hayModal = (page) => page.evaluate((sel) => [...document.querySelectorAll(sel)]
    .some(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }), MODAL);

/** Lo que muestra un asistente abierto: su texto y sus campos con valor. */
const leerAsistenteAbierto = (page, enModal) => page.evaluate((sel) => {
    const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const raiz = sel ? [...document.querySelectorAll(sel)].filter(visible).pop() : document.body;
    const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim();
    const campos = [...raiz.querySelectorAll('input, select, textarea')]
        .filter(e => visible(e) && !['hidden', 'button', 'submit', 'checkbox', 'radio'].includes(e.type))
        .map(e => {
            const fila = e.closest('tr, .form-group, .row, li') || e.parentElement;
            const valor = e.tagName === 'SELECT' ? e.options[e.selectedIndex]?.text : e.value;
            return { etiqueta: limpio(fila?.innerText).slice(0, 120), valor: limpio(valor) };
        });
    const filas = [...raiz.querySelectorAll('tr')].map(tr => [...tr.children].map(td => {
        const inp = td.querySelector('input:not([type=checkbox]):not([type=radio]):not([type=hidden])');
        return { texto: limpio(td.textContent), valor: inp ? limpio(inp.value) : null };
    }));
    return { texto: limpio(raiz.innerText).slice(0, 2500), campos, filas };
}, enModal ? MODAL : null).then(({ filas, ...r }) => ({ ...r, codigos: leerLineasPropuesta(filas) }));

/**
 * Entra a cada asistente por su nombre (el «+» solo despliega una ayuda), lee lo
 * que muestra y vuelve a la lista. Ventana dentro de la página (PPM): se acepta
 * lo que propone el SII. Página (Honorarios): se sale con Volver. Ventana nueva
 * (Boletas de Ventas): se lee y se cierra, sin «Ingresa/Reemplaza» ni «Elimina».
 */
export async function entrarAAsistentes(page, asistentes, { avisar = () => {}, foto = async () => {}, permitirFlujo = () => {} } = {}) {
    const leidos = [];
    for (const [i, a] of asistentes.entries()) {
        avisar(`Entrando al asistente ${i + 1} de ${asistentes.length}: ${a.nombre}…`);
        const antes = await page.evaluate(() => ({ h: location.hash, t: (document.body?.innerText || '').slice(0, 1500) }));
        // Algunos asistentes abren una VENTANA NUEVA (Boletas de Ventas →
        // «Resumen en Registro de Venta», 14-12-2026): hay que verla venir.
        let ventana = null;
        const alAbrir = (p) => { ventana = p; };
        page.on('popup', alAbrir);
        try {
            if (!await clicPorTexto(page, [a.nombre])) { leidos.push({ ...a, error: 'No se pudo abrir.' }); continue; }
            await pausa(parseInt(process.env.SII_PAUSA_CLIC) || 1500);
            // ¿Qué abrió? Ventana nueva, ventana dentro de la página u otra página.
            let como = null;
            for (let k = 0; k < 20 && !como; k++) {
                if (ventana) como = 'ventana';
                else if (await hayModal(page)) como = 'modal';
                else if (await page.evaluate((h, t) => location.hash !== h || (document.body?.innerText || '').slice(0, 1500) !== t, antes.h, antes.t)) como = 'pagina';
                else await pausa(500);
            }
            if (!como) { leidos.push({ ...a, error: 'Se apretó y no se abrió nada.' }); continue; }

            if (como === 'ventana') {
                // Se LEE y se CIERRA: dentro hay «Ingresa/Reemplaza» y «Elimina».
                await ventana.waitForFunction(() => document.readyState === 'complete'
                    && !/cargando/i.test(document.body?.innerText || '') && (document.body?.innerText || '').length > 50,
                { timeout: ESPERA_MS, polling: 500 }).catch(() => {});
                await pausa(1500);
                await foto(`3-asistente-${i + 1}-ventana`, ventana);
                const contenido = await leerAsistenteAbierto(ventana, false);
                leidos.push({ ...a, ...contenido, enVentanaNueva: true, direccion: ventana.url() });
                await ventana.close().catch(() => {});
                await page.bringToFront().catch(() => {});
            } else {
                const enModal = como === 'modal';
                if (!enModal) await esperarCarga(page);
                await foto(`3-asistente-${i + 1}`);
                const contenido = await leerAsistenteAbierto(page, enModal);
                const fila = { ...a, ...contenido, enVentana: enModal };
                leidos.push(fila);
                let salio = null;
                if (enModal) {
                    // La ventana del asistente se ACEPTA con lo que propone el SII
                    // («Aceptar PPMO Neto Determinado», Felipe 14-12-2026). Si no
                    // tiene «Aceptar…» o no se cierra, se sale con Cancelar.
                    const aceptar = await page.evaluate((sel) => {
                        const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.disabled; };
                        const raiz = [...document.querySelectorAll(sel)].filter(vis).pop();
                        const b = raiz && [...raiz.querySelectorAll('button, input[type=button]')]
                            .find(e => vis(e) && /^\s*aceptar\b/i.test(e.innerText || e.value));
                        return b ? (b.innerText || b.value).replace(/\s+/g, ' ').trim() : null;
                    }, MODAL);
                    if (aceptar) {
                        permitirFlujo(true);
                        try { salio = await clicYEsperar(page, [aceptar], MODAL); } finally { permitirFlujo(false); }
                        if (salio && !await hayModal(page)) {
                            fila.aceptado = aceptar;
                            avisar(`«${a.nombre}»: se apretó «${aceptar}».`);
                        } else salio = null;
                    }
                    salio = salio || (await clicYEsperar(page, ['Cancelar', 'Cerrar', 'Volver', '×'], MODAL))
                        || (await page.evaluate((sel) => { const x = [...document.querySelectorAll(`${sel} .close`)].pop(); if (x) x.click(); return !!x; }, MODAL));
                } else {
                    salio = await clicYEsperar(page, ['Volver']);
                }
                if (!salio) throw new Error(`No se pudo salir del asistente «${a.nombre}».`);
            }
        } finally {
            page.off('popup', alAbrir);
        }
        await pausa(1000);
        const lista = await page.waitForFunction(() => /asistente de c[aá]lculo/i.test(document.body?.innerText || '')
            && [...document.querySelectorAll('button')].some(b => /^\s*continuar\s*$/i.test(b.innerText) && b.getBoundingClientRect().width > 0),
        { timeout: 20000, polling: 500 }).then(() => true).catch(() => false);
        if (!lista) throw new Error(`Después de «${a.nombre}» el SII no volvió a la lista de asistentes.`);
    }
    return leidos;
}

/** Cierra los avisos que el SII pone sobre la propuesta («Atención», «ADVERTENCIA»). */
async function cerrarAvisos(page) {
    for (let i = 0; i < 5; i++) {
        const c = await clicPorTexto(page, ['Aceptar', 'Cerrar', 'Entendido']);
        if (!c) return;
        await pausa(500);
    }
}

/** Paso 5: el mensaje y las líneas de la propuesta. */
export async function leerPropuestaDePagina(page) {
    const crudo = await page.evaluate((modal) => {
        const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim();
        // Solo la propuesta: fuera las tablas de las ventanas de los asistentes
        // (el PPM también tiene un código 62, el de su cálculo).
        const filas = [...document.querySelectorAll('tr')].filter(tr => !tr.closest(modal)).map(tr => [...tr.children].map(td => {
            const inp = td.querySelector('input:not([type=checkbox]):not([type=radio]):not([type=hidden])');
            return { texto: limpio(td.textContent), valor: inp ? limpio(inp.value) : null };
        }));
        const bloques = [...document.querySelectorAll('p, div, td, span')]
            .filter(e => /estimad[oa]/i.test(e.textContent || '') && /\$|declaraci/i.test(e.textContent || '')
                && (e.textContent || '').length < 400);
        // El más chico que tenga el mensaje completo.
        bloques.sort((a, b) => a.textContent.length - b.textContent.length);
        const mensaje = limpio(bloques[0]?.textContent);
        const t = document.body?.innerText || '';
        // El RUT: el del mensaje («…HM SPA, 77.280.077-0, tienes…») o el de la barra de arriba.
        const rut = (mensaje.match(/(\d{1,2}\.?\d{3}\.?\d{3}-[\dkK])/) || t.match(/RUT:?\s*([\d.]+-[\dkK])/i) || [])[1] || null;
        return { filas, mensaje, rut };
    }, MODAL);
    const codigos = leerLineasPropuesta(crudo.filas);
    return { mensaje: crudo.mensaje || null, total: totalDelMensaje(crudo.mensaje), codigos, rut: crudo.rut };
}

// Ventanas que el SII puede abrir al guardar: GWT (la propuesta) o Bootstrap.
const DIALOGO = '.gwt-DialogBox, .gwt-PopupPanel, .modal-dialog, [role=dialog], [role=alertdialog]';
const GUARDADO_OK = /(formulario|declaraci[oó]n|informaci[oó]n|datos)[^.\n]{0,60}(guardad[oa]|grabad[oa])|(guardad[oa]|grabad[oa]) (exitosa|correcta|con [eé]xito)|se (ha )?(guardado|grabado)|guard[oó] (correctamente|exitosamente|con [eé]xito)/i;
const NO_ES_GUARDAR = /enviar|env[ií]o|pag(ar|o)\b|firm|presentar/i;

/**
 * Paso 6: «Guardar Formulario», y solo eso. Si el SII pide confirmar
 * («¿Desea guardar…?») se acepta SOLO si la pregunta habla de guardar y no de
 * enviar ni pagar. No lanza: devuelve { guardado, mensaje }.
 */
export async function guardarFormulario(page, { permitirGuardar = () => {}, avisar = () => {}, foto = async () => {} } = {}) {
    // Avisos del navegador (alert / confirm).
    const alDialogo = async (dlg) => {
        const m = dlg.message() || '';
        const vale = dlg.type() === 'alert' || (/guard|grab/i.test(m) && !NO_ES_GUARDAR.test(m));
        console.log(`💬 [Propuesta F29] Aviso del SII al guardar (${dlg.type()}): «${m.slice(0, 160)}» → ${vale ? 'aceptar' : 'cancelar'}`);
        try { if (vale) await dlg.accept(); else await dlg.dismiss(); } catch { /* ya cerrado */ }
    };
    page.on('dialog', alDialogo);
    try {
        const boton = await page.evaluateHandle(() => [...document.querySelectorAll('button, input[type=button], input[type=submit], a')]
            .find(e => {
                const r = e.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && !e.disabled
                    && String(e.innerText || e.value || '').replace(/\s+/g, ' ').trim().toLowerCase() === 'guardar formulario';
            }) || null);
        const el = boton.asElement();
        if (!el) return { guardado: false, mensaje: 'El SII no mostró el botón «Guardar Formulario».' };
        const antes = await page.evaluate(() => document.body?.innerText || '');
        const yaDecia = GUARDADO_OK.test(antes);
        avisar('Guardando el formulario en el SII (no se envía)…');
        permitirGuardar(true);
        try {
            // Clic de verdad (mouse): los botones de la propuesta son GWT.
            await el.click();
            let confirmaciones = 0;
            for (let k = 0; k < 40; k++) {
                await pausa(750);
                const v = await page.evaluate((sel, fOk, fNo) => {
                    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
                    const dialogos = [...document.querySelectorAll(sel)].filter(vis);
                    const texto = dialogos.map(d => d.innerText).join(' ');
                    const t = document.body?.innerText || '';
                    return {
                        okEnPagina: new RegExp(fOk, 'i').test(t), okEnDialogo: new RegExp(fOk, 'i').test(texto),
                        pregunta: dialogos.length > 0 && /guard|grab/i.test(texto) && !new RegExp(fNo, 'i').test(texto)
                            && /\?|desea|seguro|confirm/i.test(texto),
                        texto: texto.replace(/\s+/g, ' ').trim().slice(0, 300),
                    };
                }, DIALOGO, GUARDADO_OK.source, NO_ES_GUARDAR.source);
                if (v.okEnDialogo || (v.okEnPagina && !yaDecia)) {
                    await foto('5-guardado');
                    const mensaje = v.okEnDialogo ? v.texto
                        : (await page.evaluate((f) => (document.body?.innerText || '').split('\n').find(l => new RegExp(f, 'i').test(l)) || '', GUARDADO_OK.source)).trim();
                    // Cerrar el aviso de «guardado» si quedó abierto.
                    if (v.okEnDialogo) await clicPorTexto(page, ['Aceptar', 'Cerrar', 'OK', 'Ok'], DIALOGO).catch(() => null);
                    return { guardado: true, mensaje: mensaje || 'Formulario guardado en el SII.' };
                }
                if (v.pregunta && confirmaciones < 2) {
                    const c = await clicPorTexto(page, ['Sí', 'Si', 'Aceptar', 'OK', 'Ok', 'Confirmar'], DIALOGO).catch(() => null);
                    if (c) { confirmaciones++; console.log(`💬 [Propuesta F29] «${v.texto}» → «${c}»`); }
                }
            }
            await foto('5-guardar-sin-respuesta');
            return { guardado: false, mensaje: `Se apretó «Guardar Formulario» y el SII no confirmó que se guardó. Pantalla: ${await lineasDePantalla(page)}` };
        } finally { permitirGuardar(false); }
    } catch (e) {
        return { guardado: false, mensaje: `No se pudo guardar el formulario: ${e.message}` };
    } finally {
        page.off('dialog', alDialogo);
    }
}

/**
 * Pasos 2 a 6 sobre una página que ya está en «Declarar y Pagar F29».
 * Devuelve { yaDeclarado, mensaje }, { guardada, opciones, mensaje } o
 * { propuesta: { mensaje, total, codigos, asistentes, guardadoSii } }.
 * `guardar: false` se detiene después de leer (sin «Guardar Formulario»).
 */
export async function recorrerPropuesta(page, { mes, anio, avisar = () => {}, foto = async () => {}, permitirFlujo = () => {}, permitirGuardar = () => {}, guardar = true, rutEmpresa = null }) {
    avisar('Eligiendo el período…');
    await elegirPeriodo(page, mes, anio);

    // «Continuar desde declaración guardada» también dice «continuar»: la
    // pantalla de lo guardado se mira primero.
    let tras = await esperarTexto(page, [GUARDADA, YA_DECLARADO, /asistente de c[aá]lculo/i, /propuesta de declaraci[oó]n/i]);
    await foto('2-tras-periodo');
    let habiaGuardada = false;
    if (tras === GUARDADA) {
        const opciones = await opcionesGuardada(page);
        if (opciones.some(o => /declaraci[oó]n vigente/i.test(o))) {
            return { yaDeclarado: true, mensaje: opciones.find(o => /vigente/i.test(o)) };
        }
        avisar('El SII tiene un F29 guardado de este mes: se elige «Declara tu F29»…');
        if (!await clicYEsperar(page, ['Declara tu F29'])) {
            return { guardada: true, opciones, mensaje: `El SII tiene un F29 guardado de este mes y no se encontró «Declara tu F29». Ofrece: ${opciones.join(' · ') || 'sin opciones visibles'}.` };
        }
        habiaGuardada = true;
        tras = await esperarTexto(page, [YA_DECLARADO, /asistente de c[aá]lculo/i, /propuesta de declaraci[oó]n/i]);
        await foto('2b-declara-tu-f29');
    }
    if (tras === YA_DECLARADO) return { yaDeclarado: true, mensaje: await lineasDePantalla(page) };
    if (!tras) throw new Error(`El SII no mostró la propuesta del período. Pantalla: ${await lineasDePantalla(page)}`);

    let asistentes = [];
    if (tras.source.startsWith('asistente')) {
        avisar('Revisando los asistentes de cálculo…');
        await pausa(800);
        asistentes = await leerAsistentesDePagina(page);
        // «Cuántos salen y cuáles» (Felipe, 14-12-2026).
        avisar(`Asistentes de cálculo (${asistentes.length}): ${asistentes.map(a => `${a.nombre} ${a.realizado ? '✓ Realizado' : '✗ No realizado'}`).join(' · ') || 'ninguno'}`);
        asistentes = await entrarAAsistentes(page, asistentes, { avisar, foto, permitirFlujo });
        if (!await clicYEsperar(page, ['Continuar'])) throw new Error('No se encontró el botón «Continuar».');

        // Ventana «IMPORTANTE»: marcar la confirmación y «no debo complementar».
        const v = await esperarTexto(page, [/no debo complementar/i, /propuesta de declaraci[oó]n/i]);
        await foto('3-importante');
        if (v && v.source.startsWith('no debo')) {
            await page.evaluate(() => {
                for (const c of document.querySelectorAll('input[type=checkbox]')) {
                    const r = c.getBoundingClientRect();
                    const etiqueta = (c.closest('label')?.innerText || c.parentElement?.innerText || '');
                    if (!c.checked && r.width > 0 && /no hay informaci[oó]n adicional|confirm/i.test(etiqueta)) c.click();
                }
            });
            await pausa(400);
            // El SII arma la propuesta con un POST «enviarDatosFlujo»: se deja
            // pasar SOLO durante este clic (ver la barrera en leerPropuestaF29Sii).
            permitirFlujo(true);
            try {
                if (!await clicYEsperar(page, ['Confirmar que no debo complementar'])) {
                    throw new Error('No se encontró «Confirmar que no debo complementar».');
                }
            } finally { permitirFlujo(false); }
        }
    }

    avisar('Leyendo la propuesta…');
    if (!await esperarTexto(page, [/propuesta de declaraci[oó]n|ver detalle propuesta/i])) {
        throw new Error(`El SII no generó la propuesta. Pantalla: ${await lineasDePantalla(page)}`);
    }
    await pausa(1500);
    await cerrarAvisos(page);
    await foto('4-propuesta');
    const p = await leerPropuestaDePagina(page);
    if (!Object.keys(p.codigos).length && p.total == null) {
        throw new Error('Se abrió la propuesta pero no se pudieron leer sus montos.');
    }
    // Si el SII mostró otra empresa, la propuesta no es de este cliente: ni se
    // guarda ni se devuelve.
    const soloDigitos = (r) => String(r || '').replace(/[^0-9kK]/gi, '').toUpperCase();
    if (rutEmpresa && p.rut && soloDigitos(p.rut) !== soloDigitos(rutEmpresa)) {
        throw new Error(`El SII mostró la propuesta de otro RUT (${p.rut}).`);
    }
    const guardadoSii = guardar ? await guardarFormulario(page, { permitirGuardar, avisar, foto }) : null;
    if (guardadoSii) avisar(guardadoSii.guardado ? 'Formulario guardado en el SII (no se envió).' : guardadoSii.mensaje);
    return { propuesta: { ...p, asistentes, habiaGuardada, guardadoSii } };
}

// ----------------------------------------------------------------------------
// EL ROBOT COMPLETO
// ----------------------------------------------------------------------------

/**
 * @returns {{ ok, yaDeclarado?, mensaje?, propuesta?, error? }}  Nunca lanza por el portal.
 */
export async function leerPropuestaF29Sii({ rutLogin, clave, rutEmpresa, mes, anio, etiqueta, onProgreso = () => {} }) {
    const avisar = (detalle) => { try { onProgreso(detalle); } catch { /* informativo */ } };
    try {
        return await conCandadoSii(rutLogin, etiqueta || 'la propuesta F29', () => robot(),
            { onEspera: (o) => avisar(`Esperando a que termine ${o.etiqueta} (usa la misma clave del SII)…`) });
    } catch (e) {
        return { ok: false, error: e.message };
    }

    async function robot() {
        const browser = await lanzarNavegadorSii();
        const page = await browser.newPage();
        page.setDefaultNavigationTimeout(60000);
        const carpeta = process.env.SII_PROPUESTA_DEBUG === '1'
            ? fs.mkdtempSync(path.join(os.tmpdir(), `propuesta-f29-${anio}${String(mes).padStart(2, '0')}-`)) : null;
        if (carpeta) console.log(`🗂️  [Propuesta F29] Capturas en ${carpeta}`);
        const pausaPasos = parseInt(process.env.SII_PAUSA_PASOS) || 0;
        const foto = async (nombre, pg = page) => {
            if (carpeta) {
                try {
                    fs.writeFileSync(path.join(carpeta, `${nombre}.html`), await pg.content());
                    await pg.screenshot({ path: path.join(carpeta, `${nombre}.png`), fullPage: true });
                } catch { /* depuración */ }
            }
            if (pausaPasos) { console.log(`⏸️  [Propuesta F29] Paso «${nombre}»: pausa de ${pausaPasos / 1000} s`); await pausa(pausaPasos); }
        };
        // Depuración: qué recursos del SII no cargan (para entender cuando se pega).
        if (carpeta) {
            page.on('requestfailed', (q) => console.warn(`   ✖ no cargó: ${q.url().slice(0, 140)} (${q.failure()?.errorText})`));
            page.on('response', (r) => { if (r.status() >= 400) console.warn(`   ✖ ${r.status()}: ${r.url().slice(0, 140)}`); });
            page.on('console', (m) => { if (m.type() === 'error') console.warn(`   ✖ consola: ${m.text().slice(0, 200)}`); });
        }
        // Segunda barrera: nada que no sea GET hacia algo de envío o pago. Las
        // excepciones, cada una SOLO durante su clic:
        //  · «enviarDatosFlujo», con la que el SII guarda lo aceptado en un
        //    asistente y ARMA la propuesta tras «Confirmar que no debo
        //    complementar» (prueba en vivo 14-12-2026);
        //  · lo que mande «Guardar Formulario», salvo pagar / firmar / presentar.
        let flujoPermitido = false;
        let guardarPermitido = false;
        const permitirFlujo = (si) => { flujoPermitido = si; };
        const permitirGuardar = (si) => { guardarPermitido = si; };
        await page.setRequestInterception(true);
        page.on('request', (req) => {
            if (req.isInterceptResolutionHandled?.()) return;
            const esFlujo = /facadeService\/enviarDatosFlujo$/i.test(req.url().split('?')[0]);
            if (esFlujo && flujoPermitido) {
                console.log(`✅ [Propuesta F29] Se deja pasar ${req.url()}.`);
                if (carpeta) console.log(`   datos: ${String(req.postData() || '').slice(0, 600)}`);
                return req.continue();
            }
            if (guardarPermitido && req.method() !== 'GET') {
                if (/pagar|(?<!con)firma|presentar/i.test(req.url())) {
                    console.warn(`⛔ [Propuesta F29] Petición bloqueada al guardar: ${req.method()} ${req.url()}`);
                    return req.abort();
                }
                console.log(`💾 [Propuesta F29] Al guardar: ${req.method()} ${req.url().slice(0, 160)}`);
                if (carpeta) console.log(`   datos: ${String(req.postData() || '').slice(0, 600)}`);
                return req.continue();
            }
            if (req.method() !== 'GET' && /enviar|envio|(?<!con)firma|pagar|presentar/i.test(req.url())) {
                console.warn(`⛔ [Propuesta F29] Petición bloqueada: ${req.method()} ${req.url()}`);
                return req.abort();
            }
            return req.continue();
        });
        try {
            avisar('Entrando al SII con el RUT de la empresa…');
            const entraLaEmpresa = !rutEmpresa
                || String(rutEmpresa).replace(/[^0-9kK]/gi, '') === String(rutLogin).replace(/[^0-9kK]/gi, '');
            await entrarAlSii(page, { rutLogin, clave, entraLaEmpresa, destino: URL_PROPUESTA_F29 });
            if (!page.url().includes('propuestaf29ui')) await page.goto(URL_PROPUESTA_F29, { waitUntil: 'networkidle2' });
            await foto('1-inicio');
            const r = await recorrerPropuesta(page, { mes, anio, avisar, foto, permitirFlujo, permitirGuardar, rutEmpresa });
            if (r.yaDeclarado) return { ok: true, yaDeclarado: true, mensaje: r.mensaje };
            if (r.guardada) return { ok: true, guardada: true, mensaje: r.mensaje, opciones: r.opciones };
            return { ok: true, propuesta: r.propuesta };
        } catch (e) {
            await foto('error');
            console.error('❌ [Propuesta F29]', e.message);
            return { ok: false, error: e.message };
        } finally {
            // SIEMPRE se cierra la sesión, salga bien o mal: una sesión colgada
            // cuenta para el máximo del SII y puede bloquear al cliente o al equipo.
            const cerrada = await cerrarSesionSii(page, { timeout: 5000 }).catch(() => false);
            console.log(cerrada ? '🔒 [Propuesta F29] Sesión del SII cerrada.' : '⚠️  [Propuesta F29] No se confirmó el cierre de la sesión del SII.');
            await cerrarNavegador(browser, 'PROPUESTA-F29');
        }
    }
}
