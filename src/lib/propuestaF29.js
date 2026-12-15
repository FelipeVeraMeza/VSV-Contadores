// =====================================================================
// PROPUESTA F29 DEL SII · 14-12-2026
// ---------------------------------------------------------------------
// Lo que se lee de www4.sii.cl/propuestaf29ui («Declarar y Pagar F29»)
// y cómo se compara con el F29 que calcula el sistema. Funciones puras:
// las usan el robot (src/services/propuestaF29Sii.js), el servidor y la
// pantalla, y se prueban sin entrar al SII (qa/casos/propuesta-f29.test.mjs).
// =====================================================================
import { lineasSii } from './f29Calculo.js';

/** «583.084» → 583084 · «-3.343» → -3343 · «» → null */
export const montoSii = (texto) => {
    const t = String(texto ?? '').replace(/\s/g, '');
    if (!/\d/.test(t)) return null;
    const negativo = /^-|^\(.*\)$/.test(t);
    const n = Number(t.replace(/[^\d]/g, ''));
    return Number.isFinite(n) ? (negativo ? -n : n) : null;
};

const esCodigo = (c) => c && !c.valor && /^\d{2,4}$/.test(String(c.texto || '').trim());

/**
 * Las líneas de la propuesta a partir de las filas de sus tablas. Cada fila es
 * una lista de celdas { texto, valor } (`valor`: lo que tiene el <input> de la
 * celda, si tiene). El SII pone en una misma fila varios trios glosa · código ·
 * monto («Remanente… | 77 | 2.318.393 | Postergación… | 755 | | IVA determinado | 89 | 0»).
 * Devuelve { '538': { glosa, valor }, … }. Si un código sale dos veces, manda la
 * primera (la del detalle; las repeticiones son resúmenes).
 */
export const leerLineasPropuesta = (filas = []) => {
    const out = {};
    for (const fila of filas) {
        for (let i = 0; i < fila.length - 1; i++) {
            const c = fila[i];
            if (!esCodigo(c)) continue;
            const codigo = String(c.texto).trim();
            const sig = fila[i + 1];
            const crudo = sig.valor ?? sig.texto;
            const valor = CODIGOS_TASA.has(codigo) ? tasaSii(crudo) : montoSii(crudo);
            // La glosa es la celda de la izquierda, si no es otro monto.
            const prev = fila[i - 1];
            const glosa = prev && !esCodigo(prev) && montoSii(prev.valor ?? prev.texto) === null
                ? String(prev.texto || '').replace(/\s+/g, ' ').trim() : '';
            // Una casilla (750 suspensión PPM, 755 postergación): si viene marcada.
            if (!(codigo in out)) out[codigo] = typeof sig.marcado === 'boolean' ? { glosa, valor, marcado: sig.marcado } : { glosa, valor };
            i++; // la celda del monto ya se usó
        }
    }
    return out;
};

/** «tienes una declaración con pago de impuestos por $3.836 …» → 3836. */
export const totalDelMensaje = (mensaje) => {
    const t = String(mensaje || '');
    const m = t.match(/por\s*\$\s*([\d.]+)/i) || t.match(/\$\s*([\d.]+)/);
    if (m) return montoSii(m[1]);
    if (/sin (pago|movimiento)|no (registra|tiene) (pago|impuesto)/i.test(t)) return 0;
    return null;
};

/** Los asistentes de cálculo: [{ nombre, realizado }]. Ignora repetidos. */
export const leerAsistentes = (pares = []) => {
    const vistos = new Map();
    for (const p of pares) {
        const nombre = String(p.nombre || '').replace(/[+\s]+$/g, '').replace(/\s+/g, ' ').trim();
        if (!nombre || vistos.has(nombre)) continue;
        vistos.set(nombre, { nombre, realizado: !/no\s+realizado/i.test(p.estado || '') });
    }
    return [...vistos.values()];
};

/**
 * Nuestras líneas «Para copiar al SII» con lo que dice la propuesta al lado.
 * `d` es la declaración completa (entrada + calculados), como en lineasSii.
 * Devuelve [{ codigo, glosa, valor, sii, diferencia }] (`sii` null si la
 * propuesta no trae ese código) y cuántas no cuadran.
 */
export const compararConPropuesta = (d, propuesta) => {
    const codigos = propuesta?.codigos || {};
    const lineas = lineasSii(d).map((l) => {
        let sii = codigos[l.codigo]?.valor ?? null;
        // El total a pagar a veces no viene como línea: está en el mensaje.
        if (sii === null && l.codigo === '91' && propuesta?.total != null) sii = propuesta.total;
        const diferencia = sii === null || l.esTasa ? null : Math.round(Number(l.valor) || 0) - sii;
        // Redondeo: la base del PPM, medio peso por documento; lo demás, $10
        // (B&F 11-2026: 563 sistema 946.228, SII 946.226 → «1 línea no cuadra»).
        const tol = l.codigo === '563' ? toleranciaBasePpm(d?.dte_emitidos ?? d?.dteEmitidos) : TOLERANCIA_RCV;
        const cuadra = diferencia === null ? null : Math.abs(diferencia) <= tol;
        return { ...l, sii, diferencia, tol, cuadra };
    });
    return { lineas, distintas: lineas.filter(l => l.cuadra === false).length };
};

/**
 * COMPRAS Y VENTAS CONTRA EL SII (Felipe, 14-12-2026: «debe coincidir»).
 * Lo primero que se revisa: si el IVA de ventas y el de compras no es el mismo
 * que el SII ve en el RCV, faltan o sobran documentos, y todo lo demás sobra.
 *   Ventas:  nuestro débito fiscal  ↔ 538 TOTAL DÉBITOS
 *   Compras: nuestro crédito (facturas − notas de crédito, solo el IVA)
 *            ↔ 511 «Con derecho a crédito» (o 520 − 528 si no viene)
 *   Honorarios: nuestra retención (boletas de honorarios recibidas)
 *            ↔ 151 (si la propuesta no lo trae, el SII ve $0)
 * El detalle del SII (boletas 111, facturas 502, comprobantes 759, facturas
 * recibidas 520, NC 528…) va en `detalle` para mostrarlo debajo.
 * Diferencias de hasta $TOLERANCIA_RCV se dan por redondeo (el SII redondea
 * documento a documento).
 */
export const TOLERANCIA_RCV = 10;
// Solo códigos de MONTO conocidos (vistos en las propuestas reales): en el F29
// varios vecinos son CANTIDADES de documentos (503, 110…) y no se suman.
const DETALLE_VENTAS = ['502', '111', '759'];
const DETALLE_COMPRAS = ['520', '528'];
const DETALLE_HONORARIOS = ['151'];
// Impuesto único de los trabajadores (48). La propuesta del SII NO lo trae: lo
// informa el empleador (0 de 159 propuestas de 11-2026). MR. PASTA 11-2026
// (15-12-2026): Felipe lo agregó a mano en el SII y el robot, al guardar la
// propuesta nueva, lo habría dejado fuera. Felipe: «lee y compara con lo de
// nosotros… y nosotros manualmente al final podemos cuadrar».
const DETALLE_IMPUESTO_UNICO = ['48'];

export const compararComprasVentas = (d = {}, propuesta = null) => {
    const c = propuesta?.codigos || {};
    const v = (k) => (c[k]?.valor ?? null);
    const siiCompras = v('511') ?? (v('520') !== null ? (v('520') || 0) - (v('528') || 0) : null);
    // Sin la línea 151 en una propuesta que sí trae códigos, el SII no ve retenciones.
    const siiHonorarios = v('151') ?? (Object.keys(c).length ? 0 : null);
    const siiImpuestoUnico = v('48') ?? (Object.keys(c).length ? 0 : null);
    const fila = (clave, glosa, nuestro, sii, codigos) => {
        const n = Math.round(Number(nuestro) || 0);
        const diferencia = sii === null ? null : n - sii;
        return {
            clave, glosa, nuestro: n, sii, diferencia,
            cuadra: diferencia === null ? null : Math.abs(diferencia) <= TOLERANCIA_RCV,
            detalle: codigos.filter(k => c[k]?.valor).map(k => ({ codigo: k, glosa: c[k].glosa || '', valor: c[k].valor })),
        };
    };
    const filas = [
        fila('ventas', 'Ventas · IVA débito', d.debito_fiscal, v('538'), DETALLE_VENTAS),
        fila('compras', 'Compras · IVA crédito (facturas − notas de crédito)', d.credito_compras, siiCompras, DETALLE_COMPRAS),
        fila('honorarios', 'Honorarios · retención de las boletas recibidas', d.retencion_honorarios, siiHonorarios, DETALLE_HONORARIOS),
        fila('impuesto_unico', 'Impuesto único de los trabajadores', d.impuesto_unico, siiImpuestoUnico, DETALLE_IMPUESTO_UNICO),
    ];
    const conDato = filas.filter(f => f.cuadra !== null);
    const noCuadran = filas.filter(f => f.cuadra === false).map(f => f.clave);
    return {
        filas, noCuadran,
        cuadra: conDato.length === filas.length && conDato.every(f => f.cuadra),
        sinDato: conDato.length < filas.length,
    };
};

const pesos = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('es-CL');
const NOMBRE_FILA = { ventas: 'las ventas', compras: 'las compras', honorarios: 'los honorarios', impuesto_unico: 'el impuesto único [48]' };
// Cómo se cuadra a mano el impuesto único: el robot no escribe códigos en el SII.
const comoCuadrarImpuestoUnico = (f) => (f.sii === 0
    ? 'el SII no lo trae en la propuesta: agrégalo a mano en el formulario del SII, guarda y márcalo guardado en la app'
    : f.nuestro === 0
        ? 'en la app está en $0: cárgalo desde las liquidaciones o escríbelo en Cálculo → PPM y retenciones'
        : 'revisa las liquidaciones del mes y deja el mismo monto en la app y en el SII');

// VOUCHERS · 15-12-2026 (CONSTRUCCIONES Y REMODELACIONES S.V. 11-2026): el SII
// sumó [111] boletas $447.059 y [759] comprobantes de pago electrónico
// $447.059; la app tenía solo la boleta. Si la diferencia de ventas es justo
// lo de [759], se dice qué mirar: la misma venta con boleta y voucher se cuenta
// dos veces (se corrige en el SII); si son ventas distintas, falta el resumen
// de comprobantes (48) del RCV en la app. Quien decide es el contador.
const pistaComprobantes = (f, propuesta) => {
    const voucher = Math.round(Number(propuesta?.codigos?.['759']?.valor) || 0);
    if (!voucher || f.diferencia >= 0 || Math.abs(Math.abs(f.diferencia) - voucher) > TOLERANCIA_RCV) return '';
    return `: la diferencia es lo que el SII suma en [759] comprobantes de pago electrónico (vouchers, ${pesos(voucher)}), que la app no tiene. `
        + 'Si esas ventas también tienen boleta, es la misma venta contada dos veces: corrígelo en el formulario del SII y guárdalo a mano. '
        + 'Si son ventas distintas, falta el resumen de comprobantes (48) del RCV: vuelve a extraer el mes';
};

/**
 * Decisión de Felipe (14-12-2026): si ventas, compras u honorarios no
 * coinciden con el SII, el robot NO guarda el formulario. También frena si el
 * SII no trae el total de una fila donde nosotros sí tenemos movimiento.
 * Devuelve null si se puede guardar, o { mensaje, noCuadran }.
 */
export const motivoParaNoGuardar = (sistema, propuesta) => {
    if (!sistema) return null;
    const { filas } = compararComprasVentas(sistema, propuesta);
    const malas = filas.filter(f => f.cuadra === false || (f.sii === null && f.nuestro !== 0));
    if (!malas.length) return null;
    const detalle = malas.map(f => f.sii === null
        ? `${NOMBRE_FILA[f.clave]} (sistema ${pesos(f.nuestro)}, el SII no trae el total)`
        : `${NOMBRE_FILA[f.clave]} (sistema ${pesos(f.nuestro)}, SII ${pesos(f.sii)}, diferencia ${f.diferencia > 0 ? '+' : '−'}${pesos(Math.abs(f.diferencia))}${f.clave === 'impuesto_unico' ? `: ${comoCuadrarImpuestoUnico(f)}` : f.clave === 'ventas' ? pistaComprobantes(f, propuesta) : ''})`);
    return {
        noCuadran: malas.map(f => f.clave),
        mensaje: `no coinciden ${detalle.join('; ')}. Corrige los datos y vuelve a apretar «Iniciar».`,
    };
};

/**
 * LA VENTANA DEL PPM SE ACEPTA SOLO SI ES CORRECTA (Felipe, 15-12-2026: «debe
 * solo leer y ver si la información es correcta nomás y en ese caso aceptar»).
 * Lo que muestra el SII contra el F29 del sistema:
 *   750 «Acogido a Suspensión PPM»  debe venir SIN marcar (el robot no la toca)
 *   30  pérdida Art. 90             debe venir vacía
 *   563 base imponible              ↔ ventas netas + exentas (redondeo: medio
 *                                     peso por documento, mínimo $100)
 *   115 tasa                        MANDA LA DEL SII (Felipe, 15-12-2026: «la
 *                                     tasa no va por predeterminada… la que me dé
 *                                     el SII, esa se guarda»). Se acepta aunque
 *                                     la ficha diga otra, y después del robot se
 *                                     guarda en la ficha. Solo frena si alguien
 *                                     escribió A MANO una distinta en este mes.
 *   Sin ventas (563 = 0 y 62 = 0)   el SII no muestra tasa: se acepta igual,
 *                                     no hay PPM que pagar.
 *   62  PPM neto determinado        ↔ nuestra base × la tasa del SII (hasta $10)
 * `sistema` trae base_ppm, tasa_ppm, ppm y tasa_ppm_fuente ('ficha', 'manual',
 * 'sii', 'sin_dato'). Devuelve { ok, motivos: [texto], sii: lo leído,
 * tasaParaFicha: la tasa del SII si hay que guardarla en la ficha, o null }.
 */
export const TOLERANCIA_BASE_PPM = 100;
/**
 * Cuánto puede diferir la base (563) por redondeo: el SII saca el neto de CADA
 * documento, así que con muchos documentos se suman medios pesos. MR. PASTA
 * 11-2026: 6.099 documentos (5.645 comprobantes, 439 boletas), sistema
 * 51.927.596 contra SII 51.927.479 (+117). Mínimo $100; medio peso por documento.
 */
export const toleranciaBasePpm = (documentos) => Math.max(TOLERANCIA_BASE_PPM, Math.ceil((Number(documentos) || 0) / 2));
const tasaTxt = (t) => `${String(t).replace('.', ',')} %`;

export const revisarPpm = (sistema, codigos = {}) => {
    const v = (k) => codigos[k]?.valor ?? null;
    const sii = { base: v('563'), tasa: v('115'), ppm: v('62'), suspension: codigos['750']?.marcado === true, perdida: v('30') };
    const motivos = [];
    if (!sistema) return { ok: false, motivos: ['no hay cálculo del sistema para compararlo'], sii, tasaParaFicha: null };
    if (sii.suspension) motivos.push('el SII marca «Acogido a Suspensión PPM» (750) y el sistema no');
    if (sii.perdida) motivos.push(`el SII trae pérdida Art. 90 (30) por ${pesos(sii.perdida)}`);
    const base = Math.round(Number(sistema.base_ppm) || 0);
    const tolBase = toleranciaBasePpm(sistema.dte_emitidos);
    if (sii.base === null) motivos.push('el SII no muestra la base imponible (563)');
    else if (Math.abs(base - sii.base) > tolBase) {
        motivos.push(`la base imponible no coincide (sistema ${pesos(base)}, SII ${pesos(sii.base)}; hasta ${pesos(tolBase)} sería redondeo)`);
    }
    if (motivos.length) return { ok: false, motivos, sii, tasaParaFicha: null };

    // Sin ventas: el SII deja la tasa en blanco y el PPM en 0. Nada que pagar.
    if (sii.base === 0 && !sii.ppm) return { ok: true, motivos, sii, tasaParaFicha: null };

    if (sii.tasa === null) {
        motivos.push(`el SII no muestra la tasa (115) con una base de ${pesos(sii.base)}`);
        return { ok: false, motivos, sii, tasaParaFicha: null };
    }
    const tasa = Number(sistema.tasa_ppm) || 0;
    const distinta = Math.abs(tasa - sii.tasa) > 0.0001;
    // Escrita a mano en ESTE mes y distinta: alguien la cambió a propósito.
    if (distinta && sistema.tasa_ppm_fuente === 'manual') {
        motivos.push(`la tasa escrita a mano (${tasaTxt(tasa)}) no es la del SII (${tasaTxt(sii.tasa)}): bórrala o corrígela`);
        return { ok: false, motivos, sii, tasaParaFicha: null };
    }
    // El PPM, con nuestra base y la tasa del SII.
    const ppm = Math.round(base * sii.tasa / 100);
    if (sii.ppm === null) motivos.push('el SII no muestra el PPM (62)');
    else if (Math.abs(ppm - sii.ppm) > TOLERANCIA_RCV) {
        motivos.push(`el PPM no coincide (sistema ${pesos(ppm)} = ${pesos(base)} × ${tasaTxt(sii.tasa)}, SII ${pesos(sii.ppm)})`);
    }
    const ok = motivos.length === 0;
    const tasaParaFicha = ok && (distinta || sistema.tasa_ppm_fuente !== 'ficha') ? sii.tasa : null;
    return { ok, motivos, sii, tasaParaFicha };
};

/** ¿Es la ventana del PPM? Por su nombre o porque trae la base (563) y la tasa (115). */
export const esVentanaPpm = (nombre, codigos = {}) =>
    /\bPPM\b|provisional mensual/i.test(String(nombre || '')) || ('563' in codigos && '115' in codigos);

// Botones que el robot NUNCA aprieta: enviar la declaración, guardarla en el
// SII o ir a pagar. Leer la propuesta no necesita ninguno.
// Palabras completas: «Confirmar que no debo complementar» contiene «firmar» y
// es justamente el botón que hay que apretar.
// «Ingresa/Reemplaza» y «Elimina» están en el resumen del Registro de Venta que
// abre el asistente de Boletas (prueba en vivo 14-12-2026): cambian el registro.
/**
 * DECLARAR SIN MOVIMIENTO · decisión de Felipe (15-12-2026): cuando el SII dice
 * «no presentas información para este periodo» y NUESTRO F29 está todo en $0,
 * el robot la presenta sin movimiento. Es el ÚNICO envío que hace el robot.
 * Cualquier cifra distinta de cero (ventas, compras, honorarios, impuesto
 * único, PPM, remanente, anticipo, total) → se hace a mano. Sin cálculo del
 * sistema, tampoco.
 */
export const CAMPOS_SIN_MOVIMIENTO = ['ventas_netas', 'ventas_exentas', 'debito_fiscal', 'compras_netas', 'compras_exentas',
    'credito_compras', 'honorarios_brutos', 'retencion_honorarios', 'impuesto_unico', 'ppm', 'remanente_anterior',
    'anticipo_imputar', 'total_pagar'];
export const puedeDeclararSinMovimiento = (sistema) => Boolean(sistema)
    && CAMPOS_SIN_MOVIMIENTO.every(k => Math.round(Number(sistema[k]) || 0) === 0);

export const BOTON_PROHIBIDO = /\b(enviar|guardar|pagar|firmar|presentar|ingresa|reemplaza|elimina|eliminar|borrar)\b|declarar ahora/i;

// Códigos que son tasas (con decimales), no montos: «0.125» es 0,125 %, no 125.
const CODIGOS_TASA = new Set(['115']);
const tasaSii = (texto) => {
    const t = String(texto ?? '').trim().replace(',', '.');
    return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};
