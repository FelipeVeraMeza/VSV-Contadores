// ============================================================================
// CORREOS ESCRITOS A MANO · 30-11-2026
// ----------------------------------------------------------------------------
// Para «enviar mail a cualquier persona, no solo a contactos»: en Envío de
// correos se pueden escribir las direcciones (una por línea o separadas por
// coma o punto y coma). Se separan, se limpian, se quitan las repetidas (sin
// importar mayúsculas) y se apartan las que no son un correo.
// ============================================================================
const CORREO = /^[^@\s,;<>"']+@[^@\s,;<>"']+\.[^@\s,;<>"']{2,}$/;

/** «a@x.cl, b@y.cl\nmalo» → { validos: ['a@x.cl','b@y.cl'], invalidos: ['malo'] } */
export function separarCorreos(texto = '') {
    const piezas = String(texto)
        .split(/[\s,;]+/)
        .map((s) => s.trim().replace(/^<|>$/g, ''))
        .filter(Boolean);
    const vistos = new Set();
    const validos = [];
    const invalidos = [];
    for (const p of piezas) {
        if (!CORREO.test(p)) { invalidos.push(p); continue; }
        const clave = p.toLowerCase();
        if (vistos.has(clave)) continue;
        vistos.add(clave);
        validos.push(p);
    }
    return { validos, invalidos };
}
