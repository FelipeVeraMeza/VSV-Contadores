// ============================================================================
// VARIAS TAREAS A LA VEZ, CON TOPE · 15-12-2026
// ----------------------------------------------------------------------------
// El proceso masivo del F29 (Felipe: «que se abran al menos 4 pantallas… para
// que sea más rápido») corre hasta `n` empresas a la vez: cada trabajador toma
// la siguiente de la lista cuando termina la suya. `fn` no debería lanzar; si
// lanza, ese error se anota en el resultado y los demás siguen.
// ============================================================================

/**
 * @param {Array} items
 * @param {number} n          cuántas a la vez (mínimo 1)
 * @param {(item, i) => Promise<any>} fn
 * @returns {Promise<Array<{ ok: boolean, valor?: any, error?: Error }>>} en el orden de `items`
 */
export async function enParalelo(items, n, fn) {
    const lista = Array.isArray(items) ? items : [];
    const salida = new Array(lista.length);
    let siguiente = 0;
    const trabajador = async () => {
        while (siguiente < lista.length) {
            const i = siguiente++;
            try {
                salida[i] = { ok: true, valor: await fn(lista[i], i) };
            } catch (error) {
                salida[i] = { ok: false, error };
            }
        }
    };
    const cuantos = Math.max(1, Math.min(Math.floor(Number(n)) || 1, lista.length));
    await Promise.all(Array.from({ length: lista.length ? cuantos : 0 }, trabajador));
    return salida;
}

// ============================================================================
// CUPO QUE SE PUEDE ACHICAR · 15-12-2026
// ----------------------------------------------------------------------------
// Con 10 empresas a la vez, el contenedor de Railway se quedó sin recursos y
// Chrome murió al arrancar («spawn … EAGAIN»): 55 F29 con error sin haber
// entrado al SII. El flujo masivo toma un cupo antes de cada empresa y, si el
// navegador no pudo abrir, lo achica (`bajar`): las que vienen esperan a que
// haya espacio. Las que ya corren siguen; el cupo nunca baja de `minimo`.
// ============================================================================

/**
 * @param {number} limite  cuántas a la vez al comienzo (mínimo 1)
 * @param {{ minimo?: number, pausaBajarMs?: number, ahora?: () => number }} op
 *   `pausaBajarMs`: entre dos bajadas, para que 4 fallas juntas no lo dejen en 1.
 */
export function crearCupo(limite, { minimo = 1, pausaBajarMs = 0, ahora = () => Date.now() } = {}) {
    let lim = Math.max(1, Math.floor(Number(limite)) || 1);
    const piso = Math.max(1, Math.min(lim, Math.floor(Number(minimo)) || 1));
    let enUso = 0;
    let ultimaBajada = -Infinity;
    const espera = [];
    const despertar = () => {
        while (espera.length && enUso < lim) { enUso++; espera.shift()(); }
    };
    return {
        get limite() { return lim; },
        get enUso() { return enUso; },
        /** Espera hasta que haya espacio y lo ocupa. `primero`: se pone al comienzo de la fila. */
        tomar({ primero = false } = {}) {
            if (enUso < lim && !espera.length) { enUso++; return Promise.resolve(); }
            return new Promise(ok => (primero ? espera.unshift(ok) : espera.push(ok)));
        },
        /** Vuelve a fijar cuántas a la vez (un lote nuevo no hereda lo que bajó el anterior). */
        ajustar(n) { lim = Math.max(piso, Math.floor(Number(n)) || 1); ultimaBajada = -Infinity; despertar(); },
        soltar() { enUso = Math.max(0, enUso - 1); despertar(); },
        /** Uno menos a la vez. true si bajó; false si ya estaba en el piso o bajó hace poco. */
        bajar() {
            if (lim <= piso || ahora() - ultimaBajada < pausaBajarMs) return false;
            lim--;
            ultimaBajada = ahora();
            return true;
        },
    };
}
