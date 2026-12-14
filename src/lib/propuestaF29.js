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
            if (!(codigo in out)) out[codigo] = { glosa, valor };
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
        return { ...l, sii, diferencia };
    });
    return { lineas, distintas: lineas.filter(l => l.diferencia).length };
};

// Botones que el robot NUNCA aprieta: enviar la declaración, guardarla en el
// SII o ir a pagar. Leer la propuesta no necesita ninguno.
// Palabras completas: «Confirmar que no debo complementar» contiene «firmar» y
// es justamente el botón que hay que apretar.
// «Ingresa/Reemplaza» y «Elimina» están en el resumen del Registro de Venta que
// abre el asistente de Boletas (prueba en vivo 14-12-2026): cambian el registro.
export const BOTON_PROHIBIDO = /\b(enviar|guardar|pagar|firmar|presentar|ingresa|reemplaza|elimina|eliminar|borrar)\b|declarar ahora/i;

// Códigos que son tasas (con decimales), no montos: «0.125» es 0,125 %, no 125.
const CODIGOS_TASA = new Set(['115']);
const tasaSii = (texto) => {
    const t = String(texto ?? '').trim().replace(',', '.');
    return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};
