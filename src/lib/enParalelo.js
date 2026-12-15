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
