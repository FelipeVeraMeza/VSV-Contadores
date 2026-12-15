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
import { BOTON_PROHIBIDO, puedeDeclararSinMovimiento, leerLineasPropuesta, totalDelMensaje, leerAsistentes, motivoParaNoGuardar, revisarPpm, esVentanaPpm } from '../lib/propuestaF29.js';

export const URL_PROPUESTA_F29 = 'https://www4.sii.cl/propuestaf29ui/internet/';
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'];
const ESPERA_MS = 45000;
const pausa = (ms) => new Promise(r => setTimeout(r, ms));

// El SII no deja hacer la propuesta: ya hay una declaración del período, o el
// contribuyente no puede usar el servicio. Se devuelve el texto tal cual.
const YA_DECLARADO = /ya (existe|fue presentada|presentaste|se encuentra)|declaraci[oó]n (vigente|presentada)|ya ha(s)? declarado/i;

// «Según los antecedentes que posee el SII no presentas información para este
// periodo tributario» (AGUA YA 11-2026, 15-12-2026): no hay propuesta. El SII
// ofrece «Declarar sin movimiento», «Formulario en Pantalla» y «Upload».
// «Declarar sin movimiento» PRESENTA la declaración: el robot no lo aprieta
// nunca; se detiene y lo dice. Lo hace una persona.
export const SIN_INFORMACION = /no presentas informaci[oó]n para este periodo/i;
// La ventana del SII mientras trabaja: «Cargando...» y nada más.
export const ES_CARGANDO = /^\s*cargando[.\s…]*$/i;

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
 * (#/guardada, 14-12-2026: 2 de 3 veces). Como haría una persona (Felipe: «en
 * ese caso refresca la página»): a los 15 s se recarga (F5), hasta dos veces.
 */
async function cargaORecarga(page) {
    for (let intento = 0; ; intento++) {
        try {
            await esperarCarga(page, intento < 2 ? 15000 : ESPERA_MS);
            return;
        } catch (e) {
            if (intento >= 2) throw e;
            console.warn(`⚠️  [Propuesta F29] La página se quedó en «Cargando la aplicación»: se recarga (${intento + 1} de 2).`);
            await page.evaluate(() => { window.__cargaSeguida = 0; }).catch(() => {});
            await page.reload({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
        }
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

// Lo que el SII DICE en una pantalla que el robot no reconoce, sin el
// encabezado (última visita, título, razón social, enlace al RCV): con solo las
// 4 primeras líneas el mensaje real quedaba fuera (AGUA YA 11-2026, 15-12-2026).
const ENCABEZADO = /^(u|ú)ltima visita|^declaraci[oó]n de formulario 29|^ver registro de compras|^mi sii$|^cerrar sesi[oó]n$|^men[uú]/i;
const textoDePantalla = (page, rutEmpresa = null) => page.evaluate((enc, rut) => {
    const re = new RegExp(enc, 'i');
    const lineas = (document.body?.innerText || '').split('\n').map(l => l.trim()).filter(Boolean)
        .filter(l => !re.test(l))
        // La razón social (línea en mayúsculas con E.I.R.L. / SPA / LTDA) tampoco dice nada.
        .filter(l => !(/^[^a-z]*$/.test(l) && /(spa|e\.?i\.?r\.?l|ltda|limitada)\.?$/i.test(l)));
    const botones = [...document.querySelectorAll('button, a.btn, [role=button]')]
        .filter(e => e.getBoundingClientRect().width > 0).map(e => (e.innerText || '').trim()).filter(t => t && t.length < 60);
    const texto = lineas.join(' · ').slice(0, 500);
    return `${texto || 'pantalla vacía'}${botones.length ? ` · Botones: ${[...new Set(botones)].slice(0, 8).join(' | ')}` : ''}`;
}, ENCABEZADO.source, rutEmpresa).catch(() => 'no se pudo leer la pantalla');

// La pantalla del comienzo: «Para comenzar, selecciona el periodo a declarar».
// Solo cuenta si se ven los dos selectores (Mes y Año): el texto solo, sin
// cargar, no es la pantalla.
const pidePeriodo = (page) => page.evaluate(() => /selecciona el periodo a declarar/i.test(document.body?.innerText || '')
    && [...document.querySelectorAll('select')].filter(s => s.getBoundingClientRect().width > 0).length >= 2).catch(() => false);

/** Paso 2: Mes y Año por el TEXTO de la opción, y «Aceptar». */
export async function elegirPeriodo(page, mes, anio) {
    const listo = await page.waitForFunction(() => document.querySelectorAll('select').length >= 2,
        { timeout: ESPERA_MS, polling: 500 }).then(() => true).catch(() => false);
    if (!listo) throw new Error(`El SII no mostró la elección del período. Pantalla: ${await lineasDePantalla(page)}`);
    // Las opciones pueden llegar después que los selectores: hasta 10 s para
    // que aparezcan el mes y el año antes de decir que el SII no los ofrece.
    await page.waitForFunction((nombreMes, anioTxt) => {
        const textos = [...document.querySelectorAll('select option')].map(o => String(o.text || '').trim().toLowerCase());
        return textos.includes(nombreMes) && textos.includes(anioTxt);
    }, { timeout: 10000, polling: 500 }, MESES[mes - 1], String(anio)).catch(() => {});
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
    // AGUA YA 11-2026 (15-12-2026): recién declarada «sin movimiento», el SII
    // ya no ofrecía noviembre. No es una falla: casi siempre el mes ya se
    // declaró. Se avisa así, no como error.
    // Sin el AÑO no es que esté declarado: es un período que no corresponde.
    if (!r.anio) throw new Error(`El SII no ofrece el año ${anio} para declarar (pediste ${MESES[mes - 1]} ${anio}).`);
    if (!r.mes) {
        const e = new Error(`El SII ya no ofrece ${MESES[mes - 1]} ${anio} para declarar: casi siempre es porque ese mes ya se declaró (por ejemplo, «sin movimiento»). Revísalo en el SII y, si está declarado, márcalo declarado en la app.`);
        e.noOfrecido = true;
        throw e;
    }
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
        const caja = td.querySelector('input[type=checkbox]');
        return { texto: limpio(td.textContent), valor: inp ? limpio(inp.value) : null, ...(caja ? { marcado: caja.checked } : {}) };
    }));
    return { texto: limpio(raiz.innerText).slice(0, 2500), campos, filas };
}, enModal ? MODAL : null).then(({ filas, ...r }) => ({ ...r, codigos: leerLineasPropuesta(filas) }));

/**
 * Entra a cada asistente por su nombre (el «+» solo despliega una ayuda), lee lo
 * que muestra y vuelve a la lista. Ventana dentro de la página (PPM): se lee,
 * se compara con el sistema (revisarPpm) y SOLO si es correcta se acepta; si no,
 * se sale con Cancelar (Felipe, 15-12-2026). Página (Honorarios): se sale con
 * Volver. Ventana nueva (Boletas de Ventas): se lee y se cierra, sin
 * «Ingresa/Reemplaza» ni «Elimina».
 */
export async function entrarAAsistentes(page, asistentes, { avisar = () => {}, foto = async () => {}, permitirFlujo = () => {}, sistema = null } = {}) {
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
                    // El PPM se ACEPTA («Aceptar PPMO Neto Determinado») solo si
                    // lo que muestra coincide con el sistema; si no, Cancelar
                    // (Felipe, 15-12-2026). Si no tiene «Aceptar…» o no se
                    // cierra, también se sale con Cancelar.
                    const esPpm = esVentanaPpm(a.nombre, contenido.codigos);
                    if (esPpm) {
                        fila.revisionPpm = revisarPpm(sistema, contenido.codigos);
                        avisar(fila.revisionPpm.ok
                            ? `«${a.nombre}»: coincide con el sistema, se acepta.`
                            : `«${a.nombre}»: NO se acepta: ${fila.revisionPpm.motivos.join('; ')}.`);
                    }
                    const aceptar = esPpm && !fila.revisionPpm.ok ? null : await page.evaluate((sel) => {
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

// Archivos fijos del SII (scripts y estilos de zeus.sii.cl): no llevan datos
// del cliente ni necesitan la sesión.
export const ESTATICO_SII = /^https:\/\/zeus\.sii\.cl\/[^?#]+\.(js|css)(\?[^#]*)?$/i;

/**
 * Baja un archivo fijo del SII con hasta 4 intentos. Devuelve la respuesta para
 * `req.respond`, o null si no se pudo (y entonces lo intenta el navegador).
 * `cache` (un Map por corrida) evita bajarlo de nuevo en cada recarga.
 */
export async function bajarEstatico(url, cache = new Map(), { intentos = 4, espera = 600, bajar = fetch } = {}) {
    if (cache.has(url)) return cache.get(url);
    for (let i = 1; i <= intentos; i++) {
        try {
            const r = await bajar(url, { signal: AbortSignal.timeout(15000) });
            if (r.ok) {
                const respuesta = {
                    status: 200,
                    contentType: r.headers.get('content-type') || (/\.css(\?|$)/i.test(url) ? 'text/css' : 'application/javascript'),
                    headers: { 'access-control-allow-origin': '*' },
                    body: Buffer.from(await r.arrayBuffer()),
                };
                cache.set(url, respuesta);
                return respuesta;
            }
            if (r.status < 500) return null; // 404 y otros: que decida el navegador
        } catch { /* conexión cortada: se reintenta */ }
        if (i < intentos) await pausa(espera * i);
    }
    console.warn(`⚠️ [Propuesta F29] No se pudo bajar ${url} tras ${intentos} intentos.`);
    return null;
}

// Ventanas que el SII puede abrir al guardar: GWT (la propuesta) o Bootstrap.
const DIALOGO = '.gwt-DialogBox, .gwt-PopupPanel, .modal-dialog, [role=dialog], [role=alertdialog]';
// El aviso real (14-12-2026): «Se han guardado tus datos considerados como un
// borrador de tu declaración de Formulario 29…».
const GUARDADO_OK = /(formulario|declaraci[oó]n|informaci[oó]n|datos)[^.\n]{0,60}(guardad[oa]|grabad[oa])|(guardad[oa]|grabad[oa]) (exitosa|correcta|con [eé]xito)|se (han? )?(guardado|grabado)|guard[oó] (correctamente|exitosamente|con [eé]xito)|como un borrador/i;
const NO_ES_GUARDAR = /enviar|env[ií]o|pag(ar|o)\b|firm|presentar/i;

/**
 * Paso 6: «Guardar Formulario», y solo eso. Las ventanas que abra se aceptan
 * (Sí / Aceptar / OK; nunca un botón de enviar o pagar) y su texto queda
 * anotado. No lanza: devuelve { guardado, mensaje, metodos, ventanas }.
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
        // Qué le pide la página al SII mientras guarda. La propuesta es GWT: el
        // cuerpo dice el MÉTODO («…|SdiFacade|getMessage|…»). Prueba en vivo
        // 14-12-2026: el primer clic solo pidió el texto «IMPORTANTE» (getMessage)
        // y eso NO es guardar. Se da por guardado solo si hubo otra petición.
        const metodos = [];
        const respuestas = []; // { metodo, status } de lo que NO es getMessage
        const alResponder = (res) => {
            const q = res.request();
            if (q.method() === 'GET') return;
            const partes = String(q.postData() || '').split('|');
            const metodo = partes.length > 6 && /^\d+$/.test(partes[0]) ? partes[6] : q.url().split('?')[0].split('/').slice(-2).join('/');
            if (!/^getMessage$/i.test(metodo)) respuestas.push({ metodo, status: res.status() });
        };
        page.on('response', alResponder);
        const alPedir = (req) => {
            if (req.method() === 'GET' || /\.(js|css|png|gif|jpg|svg|woff2?)(\?|$)/i.test(req.url())) return;
            const partes = String(req.postData() || '').split('|');
            const metodo = partes.length > 6 && /^\d+$/.test(partes[0]) ? partes[6] : req.url().split('?')[0].split('/').slice(-2).join('/');
            metodos.push(metodo);
        };
        page.on('request', alPedir);
        // Prueba en vivo 14-12-2026: el SII guarda con FormularioFacade ·
        // «guardarBorradorRfiSinValidar». No cuentan getMessage (el texto de la
        // ventana), registrarBitacora ni las mediciones de Dynatrace (rb_…).
        const esGuardar = (m) => /guardar|grabar/i.test(m) && !/^rfiInternet\/rb_/i.test(m);
        const guardoDeVerdad = () => metodos.some(esGuardar);
        const vistos = [];
        avisar('Guardando el formulario en el SII (no se envía)…');
        permitirGuardar(true);
        try {
            // Clic de verdad (mouse): los botones de la propuesta son GWT.
            await el.click();
            let confirmaciones = 0;
            let guardoTarde = false;
            // MR. PASTA 11-2026 (15-12-2026): tras guardar, el SII se quedó en
            // «Cargando...» más de 45 s. Mientras diga solo eso se espera más
            // (hasta 90 s extra): sigue trabajando, no es que no haya guardado.
            let extra = 0;
            for (let k = 0; k < 60 + extra; k++) {
                await pausa(750);
                const v = await page.evaluate((sel, fOk) => {
                    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
                    const texto = [...document.querySelectorAll(sel)].filter(vis).map(d => d.innerText).join(' ').replace(/\s+/g, ' ').trim();
                    const t = document.body?.innerText || '';
                    return { texto: texto.slice(0, 400), okEnDialogo: new RegExp(fOk, 'i').test(texto), okEnPagina: new RegExp(fOk, 'i').test(t) };
                }, DIALOGO, GUARDADO_OK.source);
                if (k >= 59 + extra && extra < 120 && ES_CARGANDO.test(v.texto || '')) extra += 40;
                if (v.texto && !vistos.includes(v.texto)) {
                    vistos.push(v.texto);
                    console.log(`💬 [Propuesta F29] Ventana del SII al guardar: «${v.texto}»`);
                    await foto(`5-guardar-ventana-${vistos.length}`);
                }
                if ((v.okEnDialogo || (v.okEnPagina && !yaDecia)) && guardoDeVerdad()) {
                    await foto('5-guardado');
                    const mensaje = v.okEnDialogo ? v.texto
                        : (await page.evaluate((f) => (document.body?.innerText || '').split('\n').find(l => new RegExp(f, 'i').test(l)) || '', GUARDADO_OK.source)).trim();
                    if (v.okEnDialogo) await clicPorTexto(page, ['Aceptar', 'Cerrar', 'OK', 'Ok'], DIALOGO).catch(() => null);
                    return { guardado: true, mensaje: mensaje || 'Formulario guardado en el SII.', metodos, ventanas: vistos };
                }
                // La ventana real del SII (14-12-2026): «IMPORTANTE · AÚN NO HAS
                // DECLARADO TU FORMULARIO F29. La opción GUARDAR solo almacena los
                // datos…» con «Volver al formulario de declaración» y «Guardar y
                // declarar más tarde». Se aprieta ESE botón, por su texto exacto:
                // guarda y NO declara.
                if (v.texto && !guardoTarde && /solo almacena|a[uú]n no has declarado/i.test(v.texto)) {
                    const b = await page.evaluateHandle((sel) => {
                        const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.disabled; };
                        const raiz = [...document.querySelectorAll(sel)].filter(vis).pop();
                        return (raiz && [...raiz.querySelectorAll('button, input[type=button], a')]
                            .find(e => vis(e) && /^guardar y declarar m[aá]s tarde$/i.test(String(e.innerText || e.value || '').replace(/\s+/g, ' ').trim()))) || null;
                    }, DIALOGO);
                    const boton = b.asElement();
                    if (boton) {
                        await boton.click();
                        guardoTarde = true;
                        console.log('💬 [Propuesta F29] → «Guardar y declarar más tarde»');
                        await pausa(2500);
                        continue;
                    }
                }
                // Tras «Guardar y declarar más tarde»: el SII respondió bien a la
                // petición de guardar y la ventana se cerró → guardado.
                const respGuardar = respuestas.filter(x => esGuardar(x.metodo));
                if (guardoTarde && !v.texto && respGuardar.length && respGuardar.every(x => x.status < 400)) {
                    await foto('5-guardado');
                    return { guardado: true, mensaje: 'Formulario guardado en el SII con «Guardar y declarar más tarde». No se envió.', metodos, ventanas: vistos };
                }
                // Una ventana que abrió «Guardar Formulario» se ACEPTA (Felipe:
                // «ahí debe aceptar»). clicPorTexto nunca aprieta Enviar ni Pagar.
                if (v.texto && confirmaciones < 3) {
                    const c = await clicPorTexto(page, ['Sí', 'Si', 'Aceptar', 'OK', 'Ok', 'Confirmar', 'Continuar'], DIALOGO).catch(() => null);
                    if (c) { confirmaciones++; console.log(`💬 [Propuesta F29] → «${c}»`); await pausa(1500); }
                }
            }
            await foto('5-guardar-sin-respuesta');
            return {
                guardado: false, metodos, ventanas: vistos,
                mensaje: `Se apretó «Guardar Formulario» y el SII no confirmó que se guardó${vistos.length ? ` (mostró: «${vistos[vistos.length - 1].slice(0, 160)}»)` : ''}. Pantalla: ${await lineasDePantalla(page)}`,
            };
        } finally { permitirGuardar(false); page.off('request', alPedir); page.off('response', alResponder); }
    } catch (e) {
        return { guardado: false, mensaje: `No se pudo guardar el formulario: ${e.message}` };
    } finally {
        page.off('dialog', alDialogo);
    }
}

/** RCV y honorarios (motivoParaNoGuardar) más el PPM no aceptado, en un solo mensaje. */
const frenoParaGuardar = (sistema, propuesta, asistentes) => {
    const rcv = motivoParaNoGuardar(sistema, propuesta);
    const ppm = asistentes.find(a => a.revisionPpm && !a.revisionPpm.ok)?.revisionPpm;
    if (!rcv && !ppm) return null;
    const textoPpm = ppm ? `el PPM no se aceptó: ${ppm.motivos.join('; ')}` : '';
    return {
        noCuadran: [...(rcv?.noCuadran || []), ...(ppm ? ['ppm'] : [])],
        mensaje: rcv ? rcv.mensaje.replace(/\. Corrige/, `${ppm ? `; ${textoPpm}` : ''}. Corrige`)
            : `${textoPpm}. Corrige los datos y vuelve a apretar «Iniciar».`,
    };
};

/**
 * Pasos 2 a 6 sobre una página que ya está en «Declarar y Pagar F29».
 * Devuelve { yaDeclarado, mensaje }, { sinInformacion, opciones, mensaje },
 * { guardada, opciones, mensaje } o
 * { propuesta: { mensaje, total, codigos, asistentes, guardadoSii } }.
 * `guardar: false` se detiene después de leer (sin «Guardar Formulario»).
 */
// La ventana del SII (en vivo, ANITA MARIA 11-2026, 15-12-2026): «DECLARAR
// FORMULARIO F29 SIN MOVIMIENTO · Estás declarando el formulario 29 sin
// movimiento.» con «Cancelar» y «Enviar». Y el éxito (AGUA YA, a mano): «La
// declaración sin movimiento ha sido generada en forma exitosa · Tu Declaración
// de F29 ha sido recibida con éxito» con «Obtener certificado…» y «Finalizar».
export const VENTANA_SIN_MOVIMIENTO = /declarar formulario f29 sin movimiento/i;
export const SIN_MOVIMIENTO_OK = /sin movimiento ha sido generada en forma exitosa|ha sido recibida con [eé]xito/i;

/**
 * Presenta el F29 sin movimiento. Solo lo llama recorrerPropuesta cuando el SII
 * dijo «no presentas información» y nuestro F29 está todo en $0. Aprieta el
 * «Enviar» de ESA ventana y de ninguna otra. Si el SII no confirma, NO se
 * reintenta (se podría presentar dos veces): se dice que se revise.
 */
export async function declararSinMovimiento(page, { avisar = () => {}, foto = async () => {}, permitirSinMovimiento = () => {}, alEnviar = () => {}, esperaMs = 60000 } = {}) {
    avisar('Todo en $0 y el SII sin información: se declara SIN MOVIMIENTO…');
    const abrio = await page.evaluate(() => {
        const b = [...document.querySelectorAll('button, a, input[type=button]')]
            .find(x => x.getBoundingClientRect().width > 0 && /^declarar sin movimiento$/i.test(String(x.innerText || x.value || '').replace(/\s+/g, ' ').trim()));
        if (!b) return false;
        b.click();
        return true;
    });
    if (!abrio) return { declarado: false, mensaje: 'No se encontró «Declarar sin movimiento». Hay que hacerla a mano.' };
    const ventana = await page.waitForFunction((fuente) => [...document.querySelectorAll('.modal, [role=dialog], .modal-dialog')]
        .some(x => x.getBoundingClientRect().width > 0 && new RegExp(fuente, 'i').test(x.innerText || '')),
    { timeout: 15000, polling: 300 }, VENTANA_SIN_MOVIMIENTO.source).then(() => true).catch(() => false);
    await foto('6-sin-movimiento-ventana');
    if (!ventana) return { declarado: false, mensaje: 'El SII no mostró la ventana «Declarar formulario F29 sin movimiento». No se envió nada: hay que hacerla a mano.' };
    permitirSinMovimiento(true);
    try {
        const enviado = await page.evaluate((fuente) => {
            const vis = (e) => e.getBoundingClientRect().width > 0;
            const raiz = [...document.querySelectorAll('.modal, [role=dialog], .modal-dialog')]
                .filter(x => vis(x) && new RegExp(fuente, 'i').test(x.innerText || '')).pop();
            const b = raiz && [...raiz.querySelectorAll('button, a, input[type=button]')]
                .find(e => vis(e) && /^enviar$/i.test(String(e.innerText || e.value || '').trim()));
            if (!b) return false;
            b.click();
            return true;
        }, VENTANA_SIN_MOVIMIENTO.source);
        if (!enviado) return { declarado: false, mensaje: 'La ventana del SII no tenía «Enviar». No se envió nada: hay que hacerla a mano.' };
        alEnviar();
        avisar('Enviada sin movimiento: esperando la confirmación del SII…');
        const ok = await page.waitForFunction((fuente) => new RegExp(fuente, 'i').test(document.body?.innerText || ''),
            { timeout: esperaMs, polling: 500 }, SIN_MOVIMIENTO_OK.source).then(() => true).catch(() => false);
        await foto('7-sin-movimiento-resultado');
        if (!ok) {
            return { declarado: false, incierto: true,
                mensaje: `Se apretó «Enviar» (sin movimiento) y el SII no confirmó. NO la vuelvas a enviar: revisa en el SII «Consulta de Estado» si quedó presentada. El SII dice: ${await textoDePantalla(page)}` };
        }
        const mensaje = (await page.evaluate((fuente) => (document.body?.innerText || '').split('\n')
            .map(l => l.trim()).filter(l => new RegExp(fuente, 'i').test(l)).join(' · '), SIN_MOVIMIENTO_OK.source).catch(() => '')) || 'Declaración sin movimiento recibida con éxito.';
        // «Finalizar» cierra el trámite (Felipe: «y colocamos finalizar y ahí termina»).
        await page.evaluate(() => {
            const b = [...document.querySelectorAll('button, a')].find(x => x.getBoundingClientRect().width > 0 && /^finalizar$/i.test((x.innerText || '').trim()));
            if (b) b.click();
        }).catch(() => {});
        await pausa(1500);
        return { declarado: true, mensaje };
    } finally {
        permitirSinMovimiento(false);
    }
}

export async function recorrerPropuesta(page, { mes, anio, avisar = () => {}, foto = async () => {}, permitirFlujo = () => {}, permitirGuardar = () => {}, permitirSinMovimiento = () => {}, alEnviar = () => {}, guardar = true, rutEmpresa = null, sistema = null }) {
    avisar('Eligiendo el período…');
    // Al recargar una página pegada en «Cargando la aplicación», el SII vuelve
    // al COMIENZO: «selecciona el periodo a declarar» (prueba en vivo
    // 14-12-2026, #/guardada). Entonces se elige el período otra vez, como haría
    // una persona. Hasta 3 vueltas.
    let tras = null;
    let habiaGuardada = false;
    for (let vuelta = 1; ; vuelta++) {
        try {
            await elegirPeriodo(page, mes, anio);
        } catch (e) {
            if (e.noOfrecido) return { yaDeclarado: true, noOfrecido: true, mensaje: e.message };
            throw e;
        }
        // «Continuar desde declaración guardada» también dice «continuar»: la
        // pantalla de lo guardado se mira primero.
        tras = await esperarTexto(page, [GUARDADA, YA_DECLARADO, SIN_INFORMACION, /asistente de c[aá]lculo/i, /propuesta de declaraci[oó]n/i]);
        await foto(`2-tras-periodo${vuelta > 1 ? `-${vuelta}` : ''}`);
        if (tras === GUARDADA) {
            // SIEMPRE se sigue si el SII deja (Felipe, 15-12-2026: «debe iniciar
            // el proceso siempre»): con «Declara tu F29» a la vista se entra, aunque
            // también diga «declaración vigente». Solo se detiene si NO hay cómo
            // seguir (CIVIL PRO 11-2026: solo «vigente», «Volver» y «Salir»), y eso
            // después de una segunda mirada, por si la página estaba a medio cargar.
            const vigente = (o) => /declaraci[oó]n vigente/i.test(o);
            const declaraTu = (o) => /declara tu f29/i.test(o);
            let opciones = await opcionesGuardada(page);
            if (!opciones.some(declaraTu) && opciones.some(vigente)) {
                await pausa(3000);
                opciones = await opcionesGuardada(page);
            }
            if (!opciones.some(declaraTu) && opciones.some(vigente)) {
                return { yaDeclarado: true, mensaje: opciones.find(vigente) };
            }
            avisar('El SII tiene un F29 guardado de este mes: se elige «Declara tu F29»…');
            if (!await clicYEsperar(page, ['Declara tu F29'])) {
                return { guardada: true, opciones, mensaje: `El SII tiene un F29 guardado de este mes y no se encontró «Declara tu F29». Ofrece: ${opciones.join(' · ') || 'sin opciones visibles'}.` };
            }
            habiaGuardada = true;
            tras = await esperarTexto(page, [YA_DECLARADO, SIN_INFORMACION, /asistente de c[aá]lculo/i, /propuesta de declaraci[oó]n/i]);
            await foto(`2b-declara-tu-f29${vuelta > 1 ? `-${vuelta}` : ''}`);
        }
        // Solo si NADA de lo esperado apareció y se ve otra vez la elección del período.
        if (tras || !await pidePeriodo(page)) break;
        if (vuelta >= 3) throw new Error('El SII volvió tres veces a pedir el período (se queda en «Cargando la aplicación»). Intenta de nuevo en unos minutos.');
        avisar('El SII volvió a pedir el período (la página se recargó): se elige de nuevo…');
    }
    if (tras === YA_DECLARADO) return { yaDeclarado: true, mensaje: await lineasDePantalla(page) };
    if (tras === SIN_INFORMACION) {
        const pantalla = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
        const opciones = ['Declarar sin movimiento', 'Formulario en Pantalla', 'Upload'].filter(o => pantalla.includes(o));
        const mensaje = 'Según los antecedentes que posee el SII no presentas información para este periodo tributario.';
        // Todo en $0 en el sistema → se presenta sin movimiento (Felipe, 15-12-2026).
        const sinMovimiento = guardar && opciones.includes('Declarar sin movimiento') && puedeDeclararSinMovimiento(sistema)
            ? await declararSinMovimiento(page, { avisar, foto, permitirSinMovimiento, alEnviar }) : null;
        return { sinInformacion: true, opciones, mensaje, sinMovimiento };
    }
    if (!tras) throw new Error(`El SII no mostró la propuesta del período. El SII dice: ${await textoDePantalla(page)}`);

    let asistentes = [];
    if (tras.source.startsWith('asistente')) {
        avisar('Revisando los asistentes de cálculo…');
        await pausa(800);
        asistentes = await leerAsistentesDePagina(page);
        // «Cuántos salen y cuáles» (Felipe, 14-12-2026).
        avisar(`Asistentes de cálculo (${asistentes.length}): ${asistentes.map(a => `${a.nombre} ${a.realizado ? '✓ Realizado' : '✗ No realizado'}`).join(' · ') || 'ninguno'}`);
        asistentes = await entrarAAsistentes(page, asistentes, { avisar, foto, permitirFlujo, sistema });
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
        throw new Error(`El SII no generó la propuesta. El SII dice: ${await textoDePantalla(page)}`);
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
    // Ventas, compras y honorarios deben coincidir con el SII antes de guardar,
    // y el PPM tiene que haberse aceptado (15-12-2026).
    const freno = guardar ? frenoParaGuardar(sistema, p, asistentes) : null;
    const guardadoSii = !guardar ? null
        : freno ? { guardado: false, bloqueado: true, noCuadran: freno.noCuadran, mensaje: freno.mensaje }
            : await guardarFormulario(page, { permitirGuardar, avisar, foto });
    if (guardadoSii) avisar(guardadoSii.guardado ? 'Formulario guardado en el SII (no se envió).' : guardadoSii.mensaje);
    return { propuesta: { ...p, asistentes, habiaGuardada, guardadoSii } };
}

// ----------------------------------------------------------------------------
// EL ROBOT COMPLETO
// ----------------------------------------------------------------------------

/**
 * @returns {{ ok, yaDeclarado?, mensaje?, propuesta?, error? }}  Nunca lanza por el portal.
 */
export async function leerPropuestaF29Sii({ rutLogin, clave, rutEmpresa, mes, anio, etiqueta, sistema = null, onProgreso = () => {} }) {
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
        const estaticos = new Map();
        let flujoPermitido = false;
        let guardarPermitido = false;
        const permitirFlujo = (si) => { flujoPermitido = si; };
        const permitirGuardar = (si) => { guardarPermitido = si; };
        // Solo durante el «Enviar» de la ventana «sin movimiento»: el único envío.
        let sinMovimientoPermitido = false;
        const permitirSinMovimiento = (si) => { sinMovimientoPermitido = si; };
        // Desde que se apretó «Enviar», un error ya no se reintenta: podría duplicar.
        let seEnvio = false;
        const alEnviar = () => { seEnvio = true; };
        // Lo que la barrera cortó: si el SII se queda en blanco (HM 11-2026,
        // 15-12-2026), el error lo dice para saber si fue por eso.
        const bloqueadas = [];
        await page.setRequestInterception(true);
        page.on('request', async (req) => {
            if (req.isInterceptResolutionHandled?.()) return;
            // Prueba en vivo 14-12-2026 (MR. PASTA): zeus.sii.cl a veces corta
            // la conexión al bajar sus scripts y la aplicación del F29 queda en
            // «Cargando la aplicación» aunque se recargue. Sus archivos fijos
            // se bajan desde acá, con reintentos.
            if (req.method() === 'GET' && ESTATICO_SII.test(req.url())) {
                const r = await bajarEstatico(req.url(), estaticos);
                if (r) return req.respond(r);
                return req.continue();
            }
            const esFlujo = /facadeService\/enviarDatosFlujo$/i.test(req.url().split('?')[0]);
            if (esFlujo && flujoPermitido) {
                console.log(`✅ [Propuesta F29] Se deja pasar ${req.url()}.`);
                if (carpeta) console.log(`   datos: ${String(req.postData() || '').slice(0, 600)}`);
                return req.continue();
            }
            if (sinMovimientoPermitido && req.method() !== 'GET') {
                if (/pagar|(?<!con)firma/i.test(req.url())) {
                    console.warn(`⛔ [Propuesta F29] Petición bloqueada al declarar sin movimiento: ${req.method()} ${req.url()}`);
                    bloqueadas.push(req.url().split('?')[0].split('/').pop());
                    return req.abort();
                }
                console.log(`📨 [Propuesta F29] Sin movimiento: ${req.method()} ${req.url().slice(0, 160)}`);
                return req.continue();
            }
            if (guardarPermitido && req.method() !== 'GET') {
                if (/pagar|(?<!con)firma|presentar/i.test(req.url())) {
                    console.warn(`⛔ [Propuesta F29] Petición bloqueada al guardar: ${req.method()} ${req.url()}`);
                    bloqueadas.push(req.url().split('?')[0].split('/').pop());
                    return req.abort();
                }
                console.log(`💾 [Propuesta F29] Al guardar: ${req.method()} ${req.url().slice(0, 160)}`);
                if (carpeta) console.log(`   datos: ${String(req.postData() || '').slice(0, 600)}`);
                return req.continue();
            }
            if (req.method() !== 'GET' && /enviar|envio|(?<!con)firma|pagar|presentar/i.test(req.url())) {
                console.warn(`⛔ [Propuesta F29] Petición bloqueada: ${req.method()} ${req.url()}`);
                bloqueadas.push(req.url().split('?')[0].split('/').pop());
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
            const r = await recorrerPropuesta(page, { mes, anio, avisar, foto, permitirFlujo, permitirGuardar, permitirSinMovimiento, alEnviar, rutEmpresa, sistema });
            if (r.yaDeclarado) return { ok: true, yaDeclarado: true, noOfrecido: Boolean(r.noOfrecido), mensaje: r.mensaje };
            if (r.sinInformacion) return { ok: true, sinInformacion: true, mensaje: r.mensaje, opciones: r.opciones, sinMovimiento: r.sinMovimiento || null };
            if (r.guardada) return { ok: true, guardada: true, mensaje: r.mensaje, opciones: r.opciones };
            return { ok: true, propuesta: r.propuesta };
        } catch (e) {
            await foto('error');
            // Sin modo depuración igual queda la pantalla del error: es la única
            // forma de ver después qué mostró el SII.
            if (!carpeta) {
                try {
                    const dir = path.join(os.tmpdir(), 'propuesta-f29-fallas');
                    fs.mkdirSync(dir, { recursive: true });
                    const base = path.join(dir, `${String(rutEmpresa || rutLogin).replace(/[^0-9kK]/gi, '')}-${anio}${String(mes).padStart(2, '0')}-${Date.now()}`);
                    fs.writeFileSync(`${base}.html`, await page.content());
                    await page.screenshot({ path: `${base}.png`, fullPage: true });
                    console.error(`🗂️  [Propuesta F29] Pantalla del error en ${base}.png`);
                } catch { /* la captura no debe tapar el error */ }
            }
            const base = seEnvio
                ? `Se apretó «Enviar» (sin movimiento) y después falló: ${e.message}. NO la vuelvas a enviar: revisa en el SII «Consulta de Estado» si quedó presentada.`
                : e.message;
            const error = bloqueadas.length
                ? `${base} (el robot bloqueó: ${[...new Set(bloqueadas)].slice(0, 3).join(', ')})` : base;
            console.error('❌ [Propuesta F29]', error);
            return { ok: false, error, noReintentar: seEnvio };
        } finally {
            // SIEMPRE se cierra la sesión, salga bien o mal: una sesión colgada
            // cuenta para el máximo del SII y puede bloquear al cliente o al equipo.
            let cerrada = await cerrarSesionSii(page, { timeout: 5000 }).catch(() => false);
            // Si la pestaña se perdió (se recargó o cerró a mano), se cierra la
            // sesión desde otra pestaña del mismo navegador: comparten la sesión.
            if (!cerrada) {
                const otra = await browser.newPage().catch(() => null);
                cerrada = await cerrarSesionSii(otra, { timeout: 8000 }).catch(() => false);
            }
            console.log(cerrada ? '🔒 [Propuesta F29] Sesión del SII cerrada.' : '⚠️  [Propuesta F29] No se confirmó el cierre de la sesión del SII.');
            await cerrarNavegador(browser, 'PROPUESTA-F29');
        }
    }
}
